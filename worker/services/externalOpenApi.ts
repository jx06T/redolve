// Keep this contract aligned with externalLearningRouter. Public schema contains no account data.
const ref=(name:string)=>({$ref:`#/components/schemas/${name}`});
const string={type:'string'},integer={type:'integer'},boolean={type:'boolean'},nullableString={type:['string','null']};
const strings={type:'array',items:string};
const query=(name:string,schema:object=string,description='')=>({name,in:'query',schema,description});
const parameter=(name:string)=>({name,in:'path',required:true,schema:string});
const page=[query('limit',{type:'integer',minimum:1,maximum:50,default:20}),query('cursor',string,'Previous nextCursor')];
const scope=[query('subjectId'),query('topicId')];
const days=query('days',{type:'integer',enum:[7,15,30,60,90],default:30});
const schemaObject=(properties:object,required:string[]=[])=>({type:'object',properties,required});
const response=(schema:object)=>({description:'Successful response',content:{'application/json':{schema}}});
const errorResponse={description:'Request error',content:{'application/json':{schema:ref('Error')}}};
const binaryResponse=(mime:string)=>({description:'Private image bytes',content:{[mime]:{schema:{type:'string',format:'binary'}}}});
const read=(summary:string,schema:object,parameters:unknown[]=[])=>({summary,parameters,responses:{'200':response(schema),'401':errorResponse,'404':errorResponse,'429':errorResponse}});
const write=(summary:string,request:string,parameters:unknown[]=[],status='201',result:object={type:'object'})=>({summary,description:'Requires a read/write or read/write/delete external AI key.',parameters,
  requestBody:{required:true,content:{'application/json':{schema:ref(request)}}},responses:{[status]:response(result),'401':errorResponse,'403':errorResponse,'409':errorResponse,'422':errorResponse,'429':errorResponse,'503':errorResponse}});
const paginated=(item:string)=>schemaObject({items:{type:'array',items:ref(item)},nextCursor:nullableString,hasMore:boolean},['items','nextCursor','hasMore']);
const id=parameter('id'),runId=parameter('runId');
const run='/practice-sets/{id}/runs/{runId}',entry=run+'/entries/{entryId}',snapshot=entry+'/snapshots/{snapshotId}';
const runParams=[id,runId],entryParams=[...runParams,parameter('entryId')];
const historyPage=[query('limit',{type:'integer',minimum:1,maximum:100,default:20}),query('cursor',string,'Return nextCursor unchanged with the same filters')];
const phase=query('phase',{enum:['official','extension','review'],default:'official'},'Use the same phase to list, inspect and render snapshots. Review means post-reveal corrections.');
const snapshotParams=[...entryParams,parameter('snapshotId'),phase];
const timelineParams=[...historyPage,query('phase',{enum:['official','extension']},'Omit for both phases'),query('kind',{enum:['enter','leave','firstStroke','answer','background','foreground','confidence']})];
const historyRead=(operationId:string,summary:string,schema:object,parameters:unknown[]=runParams)=>({
  ...read(summary,schema,parameters),operationId,
  responses:{...read(summary,schema).responses,'409':errorResponse,'422':errorResponse},
});
const collection=(name:string)=>schemaObject({items:{type:'array',items:ref(name)},nextCursor:nullableString,hasMore:boolean},['items','nextCursor','hasMore']);
const historyState={deadlineAt:nullableString,lockedAt:nullableString,revealedAt:nullableString,extensionStartedAt:nullableString,extensionLockedAt:nullableString};
const runLinks=schemaObject({url:string,sheetUrl:string,historyUrl:string,eventsUrl:nullableString,phaseDetailsUrl:nullableString,comparisonUrl:string,reviewUrl:nullableString});
const directoryRow={entryId:string,position:integer,questionNumber:integer,questionId:string,result:{enum:['correct','incorrect','skipped','pending']},
  durationMs:{type:['integer','null']},snapshots:integer,extensionSnapshots:integer,reviewSnapshots:integer,hasReview:boolean,
  links:schemaObject({url:string,eventsUrl:nullableString,reviewUrl:nullableString,snapshots:{type:['object','null'],properties:{official:string,extension:string,review:string}}})};
const snapshotReason={enum:['time','leave','clear','erase','submit','timeout','manual']};
const answer={oneOf:[schemaObject({kind:{const:'choice'},optionIds:strings},['kind','optionIds']),schemaObject({kind:{const:'text'},text:string},['kind','text']),{type:'null'}]};
const content=schemaObject({ocrText:nullableString,questionType:{type:'string',enum:['single_choice','multiple_choice','fill_blank','calculation','essay','other','unknown']},
  options:{type:'array',items:schemaObject({id:string,label:string,text:string},['id','label','text'])},correctAnswer:answer},['ocrText','questionType','options','correctAnswer']);
const settings=schemaObject({timeLimitMinutes:{type:['integer','null'],minimum:1,maximum:600},hideTags:boolean,hideAnswers:boolean,hideHints:boolean});
const setInput={id:string,subjectId:string,title:string,settings:ref('SetSettings')};
const finding=schemaObject({title:string,explanation:string,kind:{type:'string',enum:['other','unit_performance','error_pattern']},evidenceIds:strings,metricIds:strings,practiceQuestionIds:strings,weaknessIds:strings,suggestedAction:string},['title','explanation']);

export const externalOpenApi={openapi:'3.1.0',info:{title:'Redolve External Learning API',version:'1.0.0',description:'Personal learning API. Use a dedicated external AI key. Read only is the default; read/write permits designated non-destructive operations. Read/write/delete additionally permits deletion operations when explicitly available in this contract. Personal question IDs use owned: or saved: prefixes; immutable text exercises use text: IDs. All list cursors are opaque and should be returned unchanged.'},
  servers:[{url:'https://redolve.jx06t.com/api/v1'}],security:[{BearerKey:[]}],
  paths:{
    '/openapi.json':{get:{...read('Get this public contract',{type:'object'}),security:[]}},
    '/me':{get:read('Check authenticated account',schemaObject({userId:string,keyPrefix:string}))},
    '/subjects':{get:read('List subject overview and learning statistics',schemaObject({subjects:{type:'array',items:{type:'object'}},days:integer,from:string,cutoff:string}),[days])},
    '/taxonomy':{get:read('Get accessible taxonomy nodes',schemaObject({items:{type:'array',items:schemaObject({id:string,parentId:nullableString,label:string,level:integer})}}))},
    '/subjects/{id}/stats':{get:read('Subject/topic statistics',ref('Stats'),[id,days,query('topicId'),query('timezone')])},
    '/subjects/{id}/weaknesses':{get:read('Weakness catalog and evidence trends',schemaObject({catalog:{type:'array',items:{type:'object'}},trends:{type:'array',items:{type:'object'}},transferPractice:{type:'array',items:{type:'object'}}}),[id,days]),post:write('Add a personal weakness candidate to the catalog without confirming evidence','WeaknessCandidate',[id])},
    '/questions':{get:read('List or export personal questions including full text and notes with include=full',paginated('Question'),[...page,...scope,query('q'),query('status',{type:'string',enum:['processing','unsolved','resolved','archived']}),query('origin',{type:'string',enum:['owned','saved']}),query('include',{type:'string',enum:['full']})])},
    '/questions/upload':{post:{summary:'Upload a new private image question and trigger usual recognition',requestBody:{required:true,content:{'multipart/form-data':{schema:schemaObject({id:string,file:{type:'string',format:'binary'},topic_id:string,source:string},['id','file'])}}},responses:{'200':response(schemaObject({id:string,questionId:string,status:string})),'401':errorResponse,'403':errorResponse,'409':errorResponse,'413':errorResponse}}},
    '/questions/batch-recognition':{post:write('Preview or apply up to 20 recognition updates; each item has an independent result','RecognitionBatch',[{name:'Idempotency-Key',in:'header',schema:string,description:'Required unless body.id is supplied'}],'200')},
    '/questions/{id}':{get:read('Full question including recognition and notes',ref('Question'),[id]),patch:write('Update unconfirmed recognition or create a human-reviewable suggestion','RecognitionPatch',[id],'200')},
    '/questions/{id}/recognize':{post:{summary:'Run Redolve AI original-image recognition preview without adopting the result',parameters:[id],responses:{'200':response(ref('Question')),'403':errorResponse,'409':errorResponse,'429':errorResponse,'503':errorResponse}}},
    '/questions/{id}/metadata':{patch:write('Update personal tags, source (owned), star and existing taxonomy assignment','MetadataPatch',[id],'200')},
    '/questions/{id}/notes':{post:write('Append a correction note with external AI provenance','AppendNote',[id],'200')},
    '/questions/{id}/revisions':{get:read('Immutable learning revisions',paginated('Revision'),[id,...page])},
    '/questions/{id}/image':{get:{summary:'Original question image',parameters:[id],responses:{'200':binaryResponse('image/*'),'404':errorResponse}}},
    '/questions/{id}/revisions/{revisionId}/image':{get:{summary:'Original image at a retained learning revision (learning ID)',parameters:[id,parameter('revisionId')],responses:{'200':binaryResponse('image/*'),'404':errorResponse}}},
    '/questions/{id}/ink':{get:read('Personal vector handwriting',schemaObject({drawData:{type:['object','null']}}),[id])},
    '/questions/{id}/correction-image':{get:{summary:'On-demand SVG containing original image and personal handwriting',parameters:[id],responses:{'200':binaryResponse('image/svg+xml'),'404':errorResponse,'413':errorResponse,'422':errorResponse}}},
    '/questions/{id}/attempts':{get:read('Question practice history',paginated('Attempt'),[id,...page,query('includeVoided',{type:'string',enum:['true','false']})])},
    '/attempts':{get:read('Practice history by subject or dates',paginated('Attempt'),[...page,...scope,query('questionId'),query('from'),query('to'),query('includeVoided')]),post:write('Append a practice attempt for a retained question revision','AttemptInput',[],'201',ref('Attempt'))},
    '/text-questions':{get:read('List external and AI-generated text exercises; missed=true selects exercises answered incorrectly',paginated('TextQuestion'),[...page,query('subjectId'),query('origin'),query('missed')]),post:write('Create a text exercise without adding to the personal wrong-question library','TextQuestionInput',[],'201',ref('TextQuestion'))},
    '/text-questions/{id}':{get:read('Read text exercise',ref('TextQuestion'),[id])},
    '/practice-sets':{get:{...read('List practice sets. Follow items[].runsUrl for attempts and history.',paginated('PracticeSet'),[...page,query('subjectId')]),operationId:'listPracticeSets'},post:write('Create an ordered practice set','PracticeSetInput',[],'201',ref('PracticeSet'))},
    '/practice-sets/generate':{post:write('Generate independent similar questions using Redolve AI','GenerationInput',[],'201',ref('PracticeSet'))},
    '/practice-sets/smart-select':{post:write('Create a practice set using existing smart original-question selection','SmartSetInput',[],'201',ref('PracticeSet'))},
    '/practice-sets/{id}':{get:read('Read practice set with pinned question revisions',ref('PracticeSet'),[id]),patch:write('Update title and, before first run, settings','SetPatch',[id],'200',ref('PracticeSet'))},
    '/practice-sets/{id}/runs':{get:{...read('List practice runs, newest first. Follow items[].links.historyUrl to locate entry IDs and available drafts.',paginated('Run'),[id,query('limit',{type:'integer',minimum:1,maximum:100,default:100}),query('cursor',string,'Previous nextCursor')]),operationId:'listPracticeRuns'},post:write('Start a durable practice run','OperationId',[id],'201',ref('Run'))},
    '/practice-sets/{id}/runs/{runId}':{get:{...read('Read submitted answers and summary. Follow links.historyUrl for per-entry evidence.',ref('Run'),[id,runId]),operationId:'getPracticeRun'}},
    [run+'/history']:{get:historyRead('getRunHistory','Start here for entry IDs, phase counts and links. Metadata only, including legacy runs without drafts.',ref('RunDirectory'),
      [...runParams,query('entryId'),query('questionId',string,'Use the pinned questionId, which can appear at more than one position'),
        query('questionNumber',{type:'integer',minimum:1,maximum:100},'One-based question number in this set'),
        query('result',{enum:['correct','incorrect','skipped','pending']},'Official grading only. pending means no submitted response yet.'),
        query('limit',{type:'integer',minimum:1,maximum:100,default:100}),query('cursor')])},
    [run+'/sheet']:{get:historyRead('getRunSheet','Get pinned questions. Answer keys and hints are hidden before reveal.',ref('PracticeSet'))},
    [run+'/phase-details']:{get:historyRead('getPhaseDetails','After reveal: read confidence, extension answers and separate grading.',ref('PhaseDetails'))},
    [run+'/comparison']:{get:historyRead('compareRun','After completion: compare with the preceding completed run of this set.',schemaObject({previous:{oneOf:[ref('Run'),{type:'null'}]}}))},
    [run+'/events']:{get:historyRead('getRunEvents','Page through all events in server receipt order. Use deviceSession and sequence for local ordering.',collection('RunEvent'),[...runParams,query('entryId'),...timelineParams])},
    [run+'/review']:{get:historyRead('getRunReview','Read the personal whole-run reflection after reveal.',ref('RunReview'))},
    [entry]:{get:historyRead('getRunEntry','Read one pinned question, submitted response, frozen official answer, extension and links. Use entryId from history, not questionId.',ref('RunEntry'),entryParams)},
    [entry+'/events']:{get:historyRead('getEntryEvents','Read changes of answers, timing, visits and confidence for this entry.',collection('RunEvent'),[...entryParams,...timelineParams])},
    [entry+'/review']:{get:historyRead('getEntryReview','Read the student reflection and stated reason for getting stuck after reveal.',ref('RunReview'),entryParams)},
    [entry+'/snapshots']:{get:historyRead('listEntrySnapshots','Read draft metadata and private links only. Choose imageUrl for the sketch, inkUrl for raw vectors.',collection('RunSnapshot'),
      [...entryParams,phase,...historyPage,query('atOrBeforeMs',{type:'integer',minimum:0,maximum:86400000},'Cumulative active question time. Add limit=1 for the closest snapshot at or before the bound.'),
        query('reason',snapshotReason),query('hasInk',boolean),query('verified',boolean)])},
    [snapshot]:{get:historyRead('getEntrySnapshot','Read one immutable snapshot by ID and phase. Blank snapshots have null imageUrl and inkUrl.',ref('RunSnapshot'),snapshotParams)},
    [snapshot+'/image']:{get:{operationId:'getEntrySnapshotImage',summary:'Render this snapshot as a private standalone SVG of the writing area. Requires the same Bearer key.',
      parameters:snapshotParams,responses:{'200':binaryResponse('image/svg+xml'),'401':errorResponse,'404':errorResponse,'413':errorResponse,'422':errorResponse,'429':errorResponse}}},
    [entry+'/assets/{assetId}']:{get:{...historyRead('getEntryInk','Read raw JSON strokes at inkUrl. assetId is the digest within this run and entry.',ref('PracticeInk'),
      [...entryParams,parameter('assetId'),{name:'If-None-Match',in:'header',schema:string}]),
      responses:{'200':{...response(ref('PracticeInk')),headers:{ETag:{schema:string}}},'304':{description:'Same authorized vector content'},
        '401':errorResponse,'404':errorResponse,'422':errorResponse,'429':errorResponse}}},
    '/practice-sets/{id}/runs/{runId}/complete':{post:{summary:'Complete a run after all entries are answered or skipped',parameters:[id,runId],responses:{'200':response(ref('Run')),'403':errorResponse,'409':errorResponse}}},
    '/practice-sets/{id}/attempts':{post:write('Submit one final answer or skip, with timing/navigation telemetry','SetResponseInput',[id],'200',ref('Run'))},
    '/analysis/reports':{get:read('List native and external subject reports',paginated('Report'),[...page,query('subjectId')]),post:write('Import a private external AI report with validated citations','ReportInput',[],'201',ref('Report'))},
    '/analysis/reports/{id}':{get:read('Read private analysis snapshot and evidence',ref('Report'),[id])},
    '/analysis/native-reports':{post:{...write('Reserve a native Redolve stage report','NativeReportInput',[],'202',ref('Report')),responses:{'202':response(ref('Report')),'200':response(ref('Report')),'403':errorResponse,'409':errorResponse,'422':errorResponse,'503':errorResponse}}},
    '/analysis/native-reports/{id}/run':{post:{summary:'Run or resume reserved native report (connected JSON response)',parameters:[id],responses:{'200':response(schemaObject({ok:boolean,data:ref('Report')})),'403':errorResponse,'409':errorResponse,'429':errorResponse,'503':errorResponse}}},
    '/study-plans':{get:read('Read current study progress plans',{type:'object'}),post:write('Create a study progress plan','StudyPlanInput',[],'200')},
    '/study-plans/{id}':{patch:write('Update plan metadata using current base values','StudyPlanPatch',[id],'200')},
    '/study-plans/{id}/step':{post:write('Apply an idempotent progress step','StudyPlanStep',[id],'200')},
  },components:{securitySchemes:{BearerKey:{type:'http',scheme:'bearer',bearerFormat:'Redolve external API key (rda_)'}},schemas:{
    Error:schemaObject({error:schemaObject({code:string,message:string},['code','message'])},['error']),
    Question:schemaObject({id:string,origin:string,learningId:nullableString,revisionId:nullableString,topicId:nullableString,status:string,tags:strings,source:nullableString,starred:boolean,
      preview:nullableString,content:ref('LearningContent'),personal:{type:'object'},notes:string,notesVersion:integer,inkVersion:integer,rowVersion:integer,metadataVersion:integer,sourceVersion:string,confirmationStatus:string,imageUrl:string,inkUrl:nullableString,correctionImageUrl:string}),
    LearningContent:content,Revision:schemaObject({id:string,revisionNo:integer,sourceVersion:string,createdBy:string,createdAt:string,content:ref('LearningContent'),personal:{type:'object'}}),
    Stats:schemaObject({scope:{type:'object'},days:integer,from:string,cutoff:string,questions:integer,prepared:integer,confirmed:integer,attempts:integer,correct:integer,automatic:integer,self:integer,units:{type:'array',items:{type:'object'}}}),
    RecognitionPatch:schemaObject({id:string,expectedRowVersion:integer,expectedSourceVersion:string,content:{type:'object',properties:{ocrText:nullableString,questionType:string,options:{type:'array',items:{type:'object'}},correctAnswer:answer}},errorReasons:{type:'array',items:{oneOf:[string,schemaObject({text:string},['text'])]}},correctionSummary:string,dryRun:boolean},['id','expectedRowVersion','expectedSourceVersion']),
    WeaknessCandidate:schemaObject({title:string,target:string},['title','target']),
    RecognitionBatch:schemaObject({id:string,dryRun:boolean,items:{type:'array',minItems:1,maxItems:20,items:schemaObject({questionId:string,expectedRowVersion:integer,expectedSourceVersion:string,content:{type:'object'},errorReasons:{type:'array',items:{}},correctionSummary:string},['questionId','expectedRowVersion','expectedSourceVersion'])}},['items']),
    MetadataPatch:schemaObject({id:string,expectedMetadataVersion:integer,tags:strings,source:string,starred:boolean,topicId:nullableString,dryRun:boolean},['id','expectedMetadataVersion']),
    AppendNote:schemaObject({id:string,expectedNotesVersion:integer,text:string,dryRun:boolean},['id','expectedNotesVersion','text']),
    AttemptInput:schemaObject({id:string,questionId:string,revisionId:string,sessionId:string,sessionItemId:string,answer,selfResult:{enum:['correct','incorrect']},clientAnsweredAt:{type:'string',format:'date-time'},clientTimezone:string,usedOriginalImage:boolean},['id','questionId','revisionId','sessionId','sessionItemId','answer','clientAnsweredAt','clientTimezone','usedOriginalImage']),
    Attempt:schemaObject({id:string,questionId:string,revisionId:string,answer,result:string,gradingMethod:string,answeredAt:string,receivedAt:string,basis:{type:'object'},usedOriginalImage:boolean}),
    TextQuestionInput:schemaObject({id:string,subjectId:string,topicId:nullableString,origin:{enum:['ai','external']},content:ref('LearningContent'),tags:strings,explanation:string,source:string,model:string,sourceQuestionIds:strings},['id','subjectId','origin','content']),
    TextQuestion:{allOf:[ref('TextQuestionInput'),schemaObject({createdAt:string})]},SetSettings:settings,
    PracticeSetInput:schemaObject({...setInput,questions:{type:'array',minItems:1,maxItems:100,items:schemaObject({questionId:string,weaknessIds:strings},['questionId'])}},['id','subjectId','title','questions']),
    GenerationInput:schemaObject({...setInput,topicId:nullableString,count:{type:'integer',minimum:1,maximum:10},difficulty:{enum:['easy','medium','hard']},instructions:string,questionIds:strings,weaknessIds:strings},['id','subjectId','title','count']),
    SmartSetInput:schemaObject({...setInput,topicId:string,count:{enum:[3,5,10]}},['id','subjectId','title']),SetPatch:schemaObject({expectedVersion:integer,title:string,settings:ref('SetSettings')},['expectedVersion']),
    PracticeSet:schemaObject({...setInput,version:integer,questionCount:integer,runsUrl:string,questions:{type:'array',items:ref('PracticeEntry')}}),
    PracticeEntry:schemaObject({id:string,questionId:string,revisionId:nullableString,origin:string,content:ref('LearningContent'),weaknessIds:strings,tags:strings,explanation:string,imageUrl:nullableString},
      ['id','questionId','content','imageUrl']),
    OperationId:schemaObject({id:string},['id']),SetResponseInput:schemaObject({id:string,runId:string,entryId:string,answer,selfResult:{enum:['correct','incorrect']},skipped:boolean,durationMs:integer,revisits:integer,answerChanges:integer,answeredAt:{type:'string',format:'date-time'},timezone:string,usedOriginalImage:boolean},['id','runId','entryId','answeredAt']),
    Run:schemaObject({id:string,setId:string,startedAt:string,completedAt:nullableString,historyAvailable:boolean,history:schemaObject(historyState),
      links:runLinks,responses:{type:'array',items:ref('RunResponse')},summary:schemaObject({correct:integer,incorrect:integer,skipped:integer,durationMs:integer})}),
    RunResponse:schemaObject({id:string,entryId:string,answer,result:{enum:['correct','incorrect','skipped']},gradingMethod:nullableString,
      durationMs:integer,revisits:integer,answerChanges:integer,answeredAt:string,originalAttemptId:nullableString,weaknessIds:strings}),
    RunDirectory:schemaObject({...historyState,setId:string,runId:string,historyAvailable:boolean,links:runLinks,items:{type:'array',items:schemaObject(directoryRow)},hasMore:boolean,nextCursor:nullableString},
      ['setId','runId','historyAvailable','links','items','hasMore','nextCursor']),
    RunEntry:schemaObject({...directoryRow,setId:string,runId:string,historyAvailable:boolean,question:ref('PracticeEntry'),
      response:{oneOf:[ref('RunResponse'),{type:'null'}]},official:{oneOf:[ref('FrozenAnswer'),{type:'null'}]},extension:{oneOf:[ref('ExtensionResult'),{type:'null'}]}},
      ['entryId','setId','runId','question','links','response','official','extension']),
    FrozenAnswer:schemaObject({answer,durationMs:integer,revisits:integer,answerChanges:integer,answeredAt:nullableString,usedOriginalImage:boolean,
      confidence:{enum:['certain','unsure','guess']},finalSnapshotId:string,finalInkDigest:nullableString}),
    ExtensionResult:schemaObject({entryId:string,answer,durationMs:integer,result:{enum:['correct','incorrect','ungraded','blank']},gradingMethod:nullableString}),
    PhaseDetails:schemaObject({confidence:{type:'object',additionalProperties:{enum:['certain','unsure','guess']}},extension:{type:'array',items:ref('ExtensionResult')},extensionWallMs:{type:['integer','null']}}),
    RunReview:schemaObject({reflection:nullableString,cause:nullableString,version:integer,updatedAt:string}),
    RunEvent:schemaObject({entryId:string,eventId:string,deviceSession:string,sequence:integer,kind:string,phase:{enum:['official','extension']},occurredAt:string,receivedAt:string,verified:boolean,progress:ref('FrozenAnswer')}),
    RunSnapshot:schemaObject({snapshotId:string,phase:{enum:['official','extension','review']},activeMs:integer,capturedAt:string,
      reason:snapshotReason,verified:{enum:[0,1]},digest:nullableString,hasInk:boolean,detailUrl:string,imageUrl:nullableString,inkUrl:nullableString},
      ['snapshotId','phase','activeMs','capturedAt','reason','verified','hasInk','detailUrl','inkUrl','imageUrl']),
    PracticeInk:schemaObject({baseWidth:{type:'number'},baseHeight:{type:'number'},calcSpaceHeight:{type:'number'},eraserMasks:{type:'array',items:{type:'object'}},
      strokes:{type:'array',items:schemaObject({color:string,width:{type:'number'},opacity:{type:'number'},tool:string,points:{type:'array',items:{type:'array',items:{type:'number'},minItems:3,maxItems:3}}})}},['strokes','eraserMasks']),
    ReportInput:schemaObject({id:string,subjectId:string,days:{enum:[7,15,30,60,90]},timezone:string,provider:string,model:string,analyzedAt:{type:'string',format:'date-time'},overview:string,questionIds:strings,questionVersions:{type:'array',items:schemaObject({questionId:string,revisionId:string},['questionId','revisionId'])},findings:{type:'array',items:finding}},['id','subjectId','provider','model','findings']),
    NativeReportInput:schemaObject({subjectId:string,timezone:string},['subjectId']),StudyPlanInput:schemaObject({id:string,name:string,unit:string,target_count:integer,created_at:integer},['id','name','unit','target_count']),
    StudyPlanPatch:schemaObject({base:{type:'object'},patch:{type:'object'}},['base','patch']),StudyPlanStep:schemaObject({operation_id:string,delta:{enum:[-1,1]}},['operation_id','delta']),
    Report:schemaObject({id:string,subjectId:string,status:string,createdAt:string,stats:ref('Stats'),interpretation:{type:['object','null']},evidence:{type:'array',items:{type:'object'}},source:{type:'object'},expired:boolean}),
  }}};

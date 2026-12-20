import getStroke from 'perfect-freehand';
import { getStrokeOptions } from '../../src/utils/strokeOptions';
import { DEFAULT_BASE_WIDTH, DEFAULT_CALC_SPACE_HEIGHT } from '../../src/config/constants';
import type { DrawData } from '../types';
import { ExternalApiError } from './externalLearning';

// Read dimensions from the existing raster, without invoking a separate image service.
function rasterDimensions(bytes: Uint8Array): { width:number;height:number;mime:string } | null {
  const data=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  if(bytes.length>=24&&data.getUint32(0)===0x89504e47&&data.getUint32(4)===0x0d0a1a0a)return {width:data.getUint32(16),height:data.getUint32(20),mime:'image/png'};
  if(bytes.length>=10&&String.fromCharCode(...bytes.subarray(0,3))==='GIF')return {width:data.getUint16(6,true),height:data.getUint16(8,true),mime:'image/gif'};
  if(bytes.length>=30&&String.fromCharCode(...bytes.subarray(0,4))==='RIFF'&&String.fromCharCode(...bytes.subarray(8,12))==='WEBP'){
    const kind=String.fromCharCode(...bytes.subarray(12,16));
    if(kind==='VP8X')return {width:1+bytes[24]+(bytes[25]<<8)+(bytes[26]<<16),height:1+bytes[27]+(bytes[28]<<8)+(bytes[29]<<16),mime:'image/webp'};
    if(kind==='VP8 '&&bytes[23]===0x9d&&bytes[24]===1&&bytes[25]===0x2a)return {width:data.getUint16(26,true)&0x3fff,height:data.getUint16(28,true)&0x3fff,mime:'image/webp'};
    if(kind==='VP8L'&&bytes[20]===0x2f){const bits=data.getUint32(21,true);return {width:(bits&0x3fff)+1,height:((bits>>>14)&0x3fff)+1,mime:'image/webp'};}
  }
  if(bytes.length>=4&&data.getUint16(0)===0xffd8){
    for(let offset=2;offset+4<=bytes.length;){
      if(bytes[offset++]!==0xff)break;while(bytes[offset]===0xff)offset++;
      const marker=bytes[offset++];if(marker===0xda||marker===0xd9)break;if(offset+2>bytes.length)break;
      const size=data.getUint16(offset);if(size<2||offset+size>bytes.length)break;
      if([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf].includes(marker)&&size>=7)return {width:data.getUint16(offset+5),height:data.getUint16(offset+3),mime:'image/jpeg'};
      offset+=size;
    }
  }
  return null;
}
const finite=(value:unknown,fallback:number,min:number,max:number)=>typeof value==='number'&&Number.isFinite(value)?Math.min(max,Math.max(min,value)):fallback;
export function correctionImage(bytes:Uint8Array,ink:unknown):Response {
  const dimensions=rasterDimensions(bytes);if(!dimensions||!dimensions.width||!dimensions.height)throw new ExternalApiError(422,'UNSUPPORTED_IMAGE','此原圖格式暫時無法合成，仍可分別讀取原圖與筆跡');
  const data=ink as Partial<DrawData>|null,width=finite(data?.baseWidth,DEFAULT_BASE_WIDTH,1,10000),imageHeight=width*dimensions.height/dimensions.width,
    calc=finite(data?.calcSpaceHeight,DEFAULT_CALC_SPACE_HEIGHT,0,3000),height=imageHeight+calc;
  const paths:string[]=[];
  for(const stroke of Array.isArray(data?.strokes)?data.strokes:[]){
    if(!Array.isArray(stroke.points)||!stroke.points.length)continue;
    const points=stroke.points.filter(p=>Array.isArray(p)&&p.length>=2&&p.every(Number.isFinite));if(!points.length)continue;
    const opts=getStrokeOptions(stroke.tool==='highlighter'?'highlighter':'pen',finite(stroke.width,2,0,20));
    const outline=getStroke(points,{size:opts.size,thinning:opts.thinning,smoothing:opts.smoothing,streamline:opts.streamline});
    if(!outline.length)continue;
    const path=outline.reduce((acc,[x,y],i,arr)=>{if(!i)return `M ${x},${y}`;const [px,py]=arr[i-1];return `${acc} Q ${px},${py} ${(x+px)/2},${(y+py)/2}`;},'');
    const color=typeof stroke.color==='string'&&/^#[0-9a-f]{3,8}$/i.test(stroke.color)?stroke.color:'#374151';
    paths.push(`<path d="${path} Z" fill="${color}" opacity="${finite(stroke.opacity,opts.opacity,0,1)}"/>`);
  }
  let binary='';for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
  const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><rect width="100%" height="100%" fill="#fafaf9"/><image width="${width}" height="${imageHeight}" href="data:${dimensions.mime};base64,${btoa(binary)}"/>${paths.join('')}</svg>`;
  return new Response(svg,{headers:{'Content-Type':'image/svg+xml; charset=utf-8','Cache-Control':'private, no-store','Content-Security-Policy':"default-src 'none'; img-src data:; sandbox",'X-Content-Type-Options':'nosniff'}});
}

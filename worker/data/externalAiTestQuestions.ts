// Fictional, deterministic fixtures. This module has no access to storage or user data.
type Fixture = [subject: string, unit: string, tag: string, question: string, answer: string, original: string, error: string, summary: string];

const fixtures: Fixture[] = [
  ['math', '三角函數', '三角恆等式', '已知 sin θ = 3/5，求 cos θ 的可能值。', '±4/5', '4/5', '忽略可能的負值', '需考慮角度所在象限。'],
  ['math', '不等式', '負數乘除', '求 -2x > 6 的解集。', 'x < -3', 'x > -3', '忘記反轉不等號', '除以負數時反轉不等號。'],
  ['math', '函數', '定義域', '求 f(x)=√(x-2) 的實數定義域。', 'x ≥ 2', 'x > 2', '漏掉端點', '根號內可等於零。'],
  ['math', '機率', '條件機率', '擲一公平骰子，已知點數為偶數，求點數大於 3 的機率。', '2/3', '1/3', '樣本空間錯誤', '條件樣本空間為 {2,4,6}。'],
  ['math', '向量', '內積', '向量 a=(1,2)、b=(3,-1)，求 a·b。', '1', '5', '乘積符號錯誤', '逐項計算 1×3+2×(-1)。'],
  ['math', '數列', '等差數列', '首項 2、公差 3 的等差數列，第 8 項為何？', '23', '26', '項數偏移', '使用 a_n=a_1+(n-1)d。'],
  ['math', '指對數', '對數定義', '解 log₂ x = 3。', '8', '6', '混淆對數與乘法', '改寫成 x=2³。'],
  ['math', '排列組合', '組合', '從 6 人中選出 2 人，不計順序，有幾種？', '15', '30', '重複計入順序', '計算 C(6,2)。'],
  ['math', '幾何', '畢氏定理', '直角三角形兩股長 6、8，斜邊多長？', '10', '14', '直接相加兩股', '以平方和開根號。'],
  ['math', '統計', '平均數', '資料 2、4、6、8 的平均數為何？', '5', '4', '加總計算錯誤', '四個數加總為 20。'],
  ['math', '方程式', '增根', '解 √(x+2)=x。', '2', '-1, 2', '平方後漏驗增根', '代回原式，x 必須非負。'],
  ['physics', '運動學', '平均速率', '物體在 20 秒內移動 100 公尺，平均速率為何？', '5 m/s', '0.2 m/s', '分子分母顛倒', '路程除以時間。'],
  ['physics', '力學', '牛頓第二定律', '質量 3 kg 的物體受淨力 12 N，加速度多大？', '4 m/s²', '36 m/s²', '公式變形錯誤', 'a=F/m。'],
  ['physics', '電學', '歐姆定律', '電阻 4 Ω 兩端電壓 8 V，電流多大？', '2 A', '32 A', '乘除混淆', 'I=V/R。'],
  ['physics', '能量', '動能', '質量 2 kg，速率 3 m/s，動能多少？', '9 J', '6 J', '漏平方', '使用 Eₖ=mv²/2。'],
  ['physics', '波動', '波速', '頻率 5 Hz、波長 2 m 的波，波速為何？', '10 m/s', '2.5 m/s', '錯誤套用公式', '波速為頻率乘以波長。'],
  ['physics', '熱學', '溫標', '攝氏 27 度約為多少 K？', '300 K', '27 K', '混淆攝氏與絕對溫標', '以 273 作近似換算。'],
  ['physics', '力學', '壓力', '力 20 N 均勻作用於 2 m² 的表面，壓力為何？', '10 Pa', '40 Pa', '面積變數用錯', '壓力等於力除以面積。'],
  ['chemistry', '化學計量', '莫耳數', '1 mol 水含有多少 mol 氫原子？', '2 mol', '1 mol', '忽略化學式下標', 'H₂O 每個分子含兩個氫原子。'],
  ['chemistry', '溶液', '濃度', '0.5 mol 溶質配成 2 L 溶液，莫耳濃度為何？', '0.25 M', '1 M', '濃度公式錯誤', '莫耳數除以溶液體積。'],
  ['chemistry', '酸鹼', 'pH', '25°C 時 pH=3 的溶液呈何性？', '酸性', '鹼性', '酸鹼方向混淆', 'pH 小於 7 呈酸性。'],
  ['chemistry', '氧化還原', '氧化數', '單質 O₂ 中氧的氧化數是多少？', '0', '-2', '忽略單質例外', '單質中元素氧化數為零。'],
  ['chemistry', '氣體', '波以耳定律', '定溫下氣體體積減半，壓力變為原來幾倍？', '2 倍', '0.5 倍', '正反比混淆', 'PV 為常數。'],
  ['english', '文法', '主動詞一致', 'Complete: She ___ to school every day. (go / goes)', 'goes', 'go', '忽略第三人稱單數', '現在簡單式第三人稱單數加 -es。'],
  ['english', '文法', '時態', 'Complete: I ___ it yesterday. (see / saw)', 'saw', 'see', '忽略時間副詞', 'yesterday 表示過去時間。'],
  ['english', '單字', '詞性', 'Choose: The problem is very ___. (difficult / difficulty)', 'difficult', 'difficulty', '詞性混淆', 'be 動詞後可用形容詞補語。'],
  ['biology', '細胞', '能量代謝', '真核細胞有氧呼吸主要在哪種胞器進行？', '粒線體', '葉綠體', '混淆胞器功能', '粒線體參與細胞呼吸。'],
  ['biology', '遺傳', '鹼基配對', 'DNA 中 A 與哪種鹼基配對？', 'T', 'G', '配對規則混淆', 'A-T、C-G。'],
  ['earth_science', '天文', '四季', '地球四季主要受哪一因素影響？', '地軸傾斜及公轉', '日地距離差異', '混淆四季成因', '日照角度與晝長隨公轉改變。'],
  ['math', '訂正長文測試', '長內容', '求方程式 2(x-3)=8 的解，並保留完整的虛構訂正筆記。', 'x=7', 'x=1', '移項符號錯誤', '由 x-3=4 得 x=7。'],
];

const longNote = ['【LONG-NOTE-BEGIN】', ...Array.from({ length: 24 }, (_, i) =>
  `第 ${String(i + 1).padStart(2, '0')} 段${i === 11 ? '【LONG-NOTE-MIDDLE】' : ''}：這是固定的虛構訂正筆記，供外部工具確認長篇資料是否完整讀取。首先將原式兩側同除以二，得到 x-3=4，再於等式兩側加上三，得到 x=7。檢查時將七代回原式，左側為 2(7-3)=8，與右側相符。這一段特別記錄當移項時使用等式兩側執行相同運算的原則，避免將常數的符號誤記。測試標記 SECTION-${String(i + 1).padStart(2, '0')}。`), '【LONG-NOTE-END】'].join('\n\n');

export const externalAiTestQuestions = fixtures.map(([subject, unit, tag, ocrText, correctAnswer, originalAnswer, error, correctionSummary], index) => ({
  id: `test-${String(index + 1).padStart(3, '0')}`,
  subject, unit, tags: [tag], status: index % 7 === 6 ? 'archived' : index % 3 === 1 ? 'unsolved' : 'resolved',
  content: { ocrText, questionType: 'short_answer', correctAnswer },
  personal: { originalAnswer, errorReasons: [error], correctionSummary, ...(index === 29 ? { correctionNotes: longNote } : {}) },
}));

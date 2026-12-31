// Recording and Gemini. The rules are the ones that passed the five spoken tests of 31/12/2026.
const MODEL = 'gemini-3.1-flash-lite';
const MAX_SECONDS = 60;

export async function startRecording(onAutoStop) {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  const recorder = new MediaRecorder(stream); // webm on Android and Chrome, mp4 on iPhone
  const chunks = [];
  recorder.ondataavailable = (e) => chunks.push(e.data);
  const done = new Promise((resolve) => {
    recorder.onstop = () => {
      stream.getTracks().forEach((t) => t.stop());
      resolve(new Blob(chunks, { type: recorder.mimeType.split(';')[0] }));
    };
  });
  const stop = () => {
    clearTimeout(timer);
    if (recorder.state !== 'inactive') recorder.stop();
    return done;
  };
  const timer = setTimeout(onAutoStop, MAX_SECONDS * 1000);
  recorder.start();
  return { stop };
}

export function buildPrompt(mode, known, current) {
  const rules = [
    'אתה מנהל רשימת קניות. ההקלטה בעברית, בדיבור חופשי, ועומדת בפני עצמה.',
    'מילות פקודה ומילות מילוי אינן מוצרים. בלי כמויות.',
    'לא מחליפים מוצר שנשמע בבירור במוצר מוכר אחר. רק כשמילה באמת לא ברורה, העדף מוצר מוכר.',
    'מוצר שלא ברשימת המוכרים מוסיפים כמו שנאמר.',
    'המילה "רסק" לבדה היא המוצר רסק עגבניות, גם כשהיא נאמרת מיד אחרי מוצר אחר ("רוטב עגבניות ורסק" הם שני מוצרים).',
    'עבור על כל ההקלטה וודא שלא הושמט אף מוצר.',
    'מוצרים מוכרים: ' + known.join(', ') + '.',
  ];
  if (mode === 'shop') {
    rules.push(
      'עכשיו קונים בסופר. החזר ב-items רק מוצרים מהרשימה הנוכחית שנאמר שנלקחו, בדיוק בשמם ברשימה.',
      'מוצר שלא היה, לא נלקח או לא הוזכר לא מוחזר.',
      'הרשימה הנוכחית: ' + current.join(', ') + '.',
    );
  } else {
    rules.push(
      'עכשיו ממלאים את הרשימה. החזר ב-items את המוצרים שצריך להוסיף: מה שנאמר שנגמר, שחסר או שצריך.',
      'מוצר שאחר כך בוטל, או שנאמר עליו שיש או שיש ממנו מספיק, לא מוחזר.',
      'שם של מתכון או מאכל שרוצים להכין אינו מוצר, אלא אם ביקשו לקנות אותו.',
    );
  }
  return rules.join('\n');
}

const toBase64 = (blob) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(',')[1]);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });

export async function askGemini(app, sdk, blob, prompt) {
  const ai = await import(sdk + 'firebase-ai.js');
  const model = ai.getGenerativeModel(ai.getAI(app, { backend: new ai.GoogleAIBackend() }), {
    model: MODEL,
    systemInstruction: prompt,
    generationConfig: {
      responseMimeType: 'application/json',
      responseSchema: ai.Schema.object({ properties: { items: ai.Schema.array({ items: ai.Schema.string() }) } }),
      thinkingConfig: { thinkingLevel: ai.ThinkingLevel.MEDIUM },
    },
  });
  const result = await model.generateContent([{ inlineData: { data: await toBase64(blob), mimeType: blob.type } }]);
  const items = JSON.parse(result.response.text()).items || [];
  return items.map((n) => String(n).trim()).filter(Boolean).slice(0, 50);
}

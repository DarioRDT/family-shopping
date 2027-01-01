// Recording and Gemini. The rules are the ones that passed the five spoken tests of 31/12/2026.
const MODEL = 'gemini-3.1-flash-lite';
const MAX_SECONDS = 60;
const QUIET_MS = 2000; // this much silence after speech ends the recording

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
    clearInterval(watch);
    if (recorder.state !== 'inactive') recorder.stop();
    return done;
  };
  const timer = setTimeout(onAutoStop, MAX_SECONDS * 1000);
  let watch;
  recorder.start();

  // How loud the voice is right now (0 to 1), for the animation.
  let level = () => 0;
  try {
    const audio = new AudioContext();
    const meter = audio.createAnalyser();
    meter.fftSize = 512;
    audio.createMediaStreamSource(stream).connect(meter);
    const samples = new Uint8Array(meter.fftSize);
    level = () => {
      meter.getByteTimeDomainData(samples);
      const sum = samples.reduce((t, v) => t + ((v - 128) / 128) ** 2, 0);
      return Math.min(1, Math.sqrt(sum / samples.length) * 6);
    };
    done.then(() => audio.close());
    audio.resume();
    // Silence counts only after something was said. "Quiet" is relative to the loudest
    // sound so far, so the noise of a shop does not count as talking.
    let peak = 0;
    let lastVoice = 0;
    watch = setInterval(() => {
      const now = level();
      peak = Math.max(peak, now);
      if (now > Math.max(0.1, peak * 0.3)) lastVoice = Date.now();
      else if (lastVoice && Date.now() - lastVoice >= QUIET_MS) {
        clearInterval(watch);
        onAutoStop();
      }
    }, 100);
  } catch { /* the animation just stays still */ }

  return { stop, level };
}

export function buildPrompt(known, current) {
  const rules = [
    'אתה מנהל רשימת קניות. ההקלטה בעברית, בדיבור חופשי, ועומדת בפני עצמה.',
    'מילות פקודה ומילות מילוי אינן מוצרים. בלי כמויות.',
    'לא מחליפים מוצר שנשמע בבירור במוצר מוכר אחר. רק כשמילה באמת לא ברורה, העדף מוצר מוכר.',
    'מוצר שלא ברשימת המוכרים מוסיפים כמו שנאמר.',
    'המילה "רסק" לבדה היא המוצר רסק עגבניות, גם כשהיא נאמרת מיד אחרי מוצר אחר ("רוטב עגבניות ורסק" הם שני מוצרים).',
    'עבור על כל ההקלטה וודא שלא הושמט אף מוצר.',
    'מוצרים מוכרים: ' + known.join(', ') + '.',
  ];
  rules.push(
    'באותה הקלטה אפשר גם להוסיף וגם להוריד. החזר ב-add את המוצרים להוספה לרשימה וב-remove את המוצרים להורדה ממנה.',
    'ב-remove מחזירים רק מוצרים מהרשימה הנוכחית, בדיוק בשמם ברשימה. מוצר לא יופיע גם ב-add וגם ב-remove.',
    'מוצר שנאמר ואז בוטל באותה הקלטה, ואינו ברשימה הנוכחית, לא מוחזר בכלל.',
    'שם של מתכון או מאכל שרוצים להכין אינו מוצר, אלא אם ביקשו לקנות אותו.',
  );
  rules.push(
    'עכשיו ממלאים את הרשימה. מה שנאמר שנגמר, שחסר, שצריך, או שרק נאמר שמו: ב-add.',
    'מה שביקשו להוריד או למחוק, או שנאמר עליו שלא צריך, שיש בבית או שיש ממנו מספיק: ב-remove.',
  );
  rules.push('הרשימה הנוכחית: ' + (current.join(', ') || 'ריקה') + '.');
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
      responseSchema: ai.Schema.object({ properties: {
        add: ai.Schema.array({ items: ai.Schema.string() }),
        remove: ai.Schema.array({ items: ai.Schema.string() }),
      } }),
      thinkingConfig: { thinkingLevel: ai.ThinkingLevel.MEDIUM },
    },
  });
  const result = await model.generateContent([{ inlineData: { data: await toBase64(blob), mimeType: blob.type } }]);
  const heard = JSON.parse(result.response.text());
  const clean = (list) => (list || []).map((n) => String(n).trim()).filter(Boolean).slice(0, 50);
  return { add: clean(heard.add), remove: clean(heard.remove) };
}

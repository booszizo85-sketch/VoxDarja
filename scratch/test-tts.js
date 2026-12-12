require('dotenv').config({ path: '../.env' });
const { GoogleGenAI } = require('@google/genai');

async function test() {
  const client = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY_1 || process.env.GEMINI_API_KEY });
  try {
    const result = await client.models.generateContentStream({
      model: 'gemini-2.5-flash-preview-tts',
      contents: [{ role: 'user', parts: [{ text: 'مرحبا، هذا اختبار للصوت.' }] }],
      config: {
        responseModalities: ['audio'],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: {
              voiceName: 'Charon'
            }
          }
        }
      }
    });
    console.log("Success! Stream started.");
    for await (const chunk of result) {
      console.log("Got chunk");
      break;
    }
  } catch (e) {
    console.error("Error:", e.message);
  }
}
test();

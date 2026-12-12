import os
import requests
from dotenv import load_dotenv

load_dotenv('../.env')
api_key = os.getenv('GEMINI_API_KEY_1') or os.getenv('GEMINI_API_KEY')
if not api_key:
    print("NO API KEY")
    exit(1)

url = f"https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-preview-tts:generateContent?key={api_key}"
data = {
    "contents": [{"role": "user", "parts": [{"text": "مرحبا هذا اختبار"}]}],
    "generationConfig": {
        "responseModalities": ["AUDIO"],
        "speechConfig": {
            "voiceConfig": {
                "prebuiltVoiceConfig": {
                    "voiceName": "Charon"
                }
            }
        }
    }
}
response = requests.post(url, json=data)
print(response.status_code)
print(response.text[:500])

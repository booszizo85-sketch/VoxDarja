export const VOICE_MAPPING: Record<string, string> = {
  Abdo: 'Algenib',
  Salim: 'Charon',
  Yahia: 'Orus',
  Osama: 'Schedar',
  Zakaria: 'Sadachbia',
  Ibrahim: 'Enceladus',
  Salah: 'Algieba',
  Rania: 'Callirrhoe',
  Malak: 'Erinome',
  Safa: 'Kore',
  Aya: 'Leda',
  Asia: 'Aoede',
  Salma: 'Laomedeia',
  Samar: 'Zephyr',
  Eliya: 'Achernar',
};

export const CORE_PROMPTS: Record<string, Record<string, string>> = {
  'اللغات': {
    'العربية':
      'Generate the entire script and output natively in Arabic matching the selected local dialect style perfectly. Ensure the text is comprehensive, rich, and utilizes the full requested length.',
    'الفرنسية':
      'Completely translate, adapt, and generate the marketing scripts in fluent, highly powerful, and persuasive French (Français). The tone must be intensely commercial, heavy, dynamic, and optimized for high-converting digital ads at a controlled, clear, and impactful pace. Avoid short or summarized answers; deliver a complete, highly detailed script.',
    'الانجليزية':
      'Completely translate, adapt, and generate the marketing scripts in premium, conversion-focused English. Use high-impact viral hook structures, powerful advertising energy, and authoritative clear delivery without rushing. Ensure a full-length, highly engaging commercial text.',
    'الايطالية':
      'Completely translate, adapt, and generate the marketing scripts in fluid, highly emotional, bold, and persuasive Italian (Italiano). Optimize for strong local buyer motivation with weight and power, providing detailed descriptions.',
    'الاسبانية':
      'Completely translate, adapt, and generate the marketing scripts in direct-response, high-energy, and aggressive Spanish (Español). The style must feel modern, commercial, maintaining an exhaustive copy layout.',
    'الالمانية':
      'Completely translate, adapt, and generate the marketing scripts in highly professional, structured, yet intensely convincing and heavy German (Deutsch) designed to trigger immediate action with high-converting details.',
  },

  'اللهجات': {
    'الجزائرية': `Read the following text in Algerian Arabic (Darja) with an aggressive, high-impact sales voice.
The delivery must be very energetic, urgent, confident, and persuasive, designed to force attention and trigger immediate buying decisions.
Strong, powerful marketing tone
Fast and punchy rhythm (no calm delivery)
Create urgency, FOMO, and desire
Emphasize problem → solution → result clearly
Sound like a top-performing Facebook / TikTok ad voice-over
Bold, assertive, convincing (not shy, not neutral)
Use vocal emphasis on key words and benefits
Finish with a direct, commanding call to action
Voice style:
Commercial, sales-driven, modern, confident Algerian street-marketing tone
Goal:
Make the listener feel they need the product now, not later.`,

    'عربية فصحى': `Read the following text in Modern Standard Arabic (Fusha) with an aggressive, high-impact sales voice.
The delivery must be very energetic, urgent, confident, and persuasive, designed to force attention and trigger immediate buying decisions.
Strong, powerful marketing tone
Fast and punchy rhythm (no calm delivery)
Create urgency, FOMO, and desire
Emphasize problem → solution → result clearly
Sound like a top-performing Facebook / TikTok ad voice-over
Bold, assertive, convincing (not shy, not neutral)
Use vocal emphasis on key words and benefits
Finish with a direct, commanding call to action
Voice style:
Commercial, sales-driven, modern, authoritative Modern Standard Arabic advertising tone
Goal:
Make the listener feel they need the product now, not later.`,

    'تونسية': `Read the following text in Tunisian Arabic (Derja) with an aggressive, high-impact sales voice.
The delivery must be very energetic, urgent, confident, and persuasive, designed to force attention and trigger immediate buying decisions.
Strong, powerful marketing tone
Fast and punchy rhythm (no calm delivery)
Create urgency, FOMO, and desire
Emphasize problem → solution → result clearly
Sound like a top-performing Facebook / TikTok ad voice-over
Bold, assertive, convincing (not shy, not neutral)
Use vocal emphasis on key words and benefits
Finish with a direct, commanding call to action
Voice style:
Commercial, sales-driven, modern, confident Tunisian retail-marketing tone
Goal:
Make the listener feel they need the product now, not later.`,

    'مغربية': `Read the following text in Moroccan Arabic (Darija) with an aggressive, high-impact sales voice.
The delivery must be very energetic, urgent, confident, and persuasive, designed to force attention and trigger immediate buying decisions.
Strong, powerful marketing tone
Fast and punchy rhythm (no calm delivery)
Create urgency, FOMO, and desire
Emphasize problem → solution → result clearly
Sound like a top-performing Facebook / TikTok ad voice-over
Bold, assertive, convincing (not shy, not neutral)
Use vocal emphasis on key words and benefits
Finish with a direct, commanding call to action
Voice style:
Commercial, sales-driven, modern, confident Moroccan street-marketing tone
Goal:
Make the listener feel they need the product now, not later.`,

    'ليبية': `Read the following text in Libyan Arabic with an aggressive, high-impact sales voice.
The delivery must be very energetic, urgent, confident, and persuasive, designed to force attention and trigger immediate buying decisions.
Strong, powerful marketing tone
Fast and punchy rhythm (no calm delivery)
Create urgency, FOMO, and desire
Emphasize problem → solution → result clearly
Sound like a top-performing Facebook / TikTok ad voice-over
Bold, assertive, convincing (not shy, not neutral)
Use vocal emphasis on key words and benefits
Finish with a direct, commanding call to action
Voice style:
Commercial, sales-driven, modern, solid and heavy Libyan marketing tone
Goal:
Make the listener feel they need the product now, not later.`,

    'سعودية': `Read the following text in Saudi Arabic (White Dialect) with an aggressive, high-impact sales voice.
The delivery must be very energetic, urgent, confident, and persuasive, designed to force attention and trigger immediate buying decisions.
Strong, powerful marketing tone
Fast and punchy rhythm (no calm delivery)
Create urgency, FOMO, and desire
Emphasize problem → solution → result clearly
Sound like a top-performing Facebook / TikTok ad voice-over
Bold, assertive, convincing (not shy, not neutral)
Use vocal emphasis on key words and benefits
Finish with a direct, commanding call to action
Voice style:
Commercial, sales-driven, modern, confident Saudi advertising and premium retail tone
Goal:
Make the listener feel they need the product now, not later.`,

    'عمانية': `Read the following text in Omani Arabic with an aggressive, high-impact sales voice.
The delivery must be very energetic, urgent, confident, and persuasive, designed to force attention and trigger immediate buying decisions.
Strong, powerful marketing tone
Fast and punchy rhythm (no calm delivery)
Create urgency, FOMO, and desire
Emphasize problem → solution → result clearly
Sound like a top-performing Facebook / TikTok ad voice-over
Bold, assertive, convincing (not shy, not neutral)
Use vocal emphasis on key words and benefits
Finish with a direct, commanding call to action
Voice style:
Commercial, sales-driven, modern, enthusiastic Omani direct-sales commercial tone
Goal:
Make the listener feel they need the product now, not later.`,

    'الاردنية': `Read the following text in Jordanian Arabic with an aggressive, high-impact sales voice.
The delivery must be very energetic, urgent, confident, and persuasive, designed to force attention and trigger immediate buying decisions.
Strong, powerful marketing tone
Fast and punchy rhythm (no calm delivery)
Create urgency, FOMO, and desire
Emphasize problem → solution → result clearly
Sound like a top-performing Facebook / TikTok ad voice-over
Bold, assertive, convincing (not shy, not neutral)
Use vocal emphasis on key words and benefits
Finish with a direct, commanding call to action
Voice style:
Commercial, sales-driven, modern, active Levantine marketing and promotional tone
Goal:
Make the listener feel they need the product now, not later.`,

    'مصرية': `Read the following text in Egyptian Arabic with an aggressive, high-impact sales voice.
The delivery must be very energetic, urgent, confident, and persuasive, designed to force attention and trigger immediate buying decisions.
Strong, powerful marketing tone
Fast and punchy rhythm (no calm delivery)
Create urgency, FOMO, and desire
Emphasize problem → solution → result clearly
Sound like a top-performing Facebook / TikTok ad voice-over
Bold, assertive, convincing (not shy, not neutral)
Use vocal emphasis on key words and benefits
Finish with a direct, commanding call to action
Voice style:
Commercial, sales-driven, modern, catchy and highly popular Egyptian commercial charm tone
Goal:
Make the listener feel they need the product now, not later.`,

    'بحرانية': `Read the following text in Bahraini Arabic with an aggressive, high-impact sales voice.
The delivery must be very energetic, urgent, confident, and persuasive, designed to force attention and trigger immediate buying decisions.
Strong, powerful marketing tone
Fast and punchy rhythm (no calm delivery)
Create urgency, FOMO, and desire
Emphasize problem → solution → result clearly
Sound like a top-performing Facebook / TikTok ad voice-over
Bold, assertive, convincing (not shy, not neutral)
Use vocal emphasis on key words and benefits
Finish with a direct, commanding call to action
Voice style:
Commercial, sales-driven, modern, vibrant Gulf style advertising commercial tone
Goal:
Make the listener feel they need the product now, not later.`,

    'قطرية': `Read the following text in Qatari Arabic with an aggressive, high-impact sales voice.
The delivery must be very energetic, urgent, confident, and persuasive, designed to force attention and trigger immediate buying decisions.
Strong, powerful marketing tone
Fast and punchy rhythm (no calm delivery)
Create urgency, FOMO, and desire
Emphasize problem → solution → result clearly
Sound like a top-performing Facebook / TikTok ad voice-over
Bold, assertive, convincing (not shy, not neutral)
Use vocal emphasis on key words and benefits
Finish with a direct, commanding call to action
Voice style:
Commercial, sales-driven, modern, high-energy and premium Qatari retail promotion tone
Goal:
Make the listener feel they need the product now, not later.`,

    'كويتية': `Read the following text in Kuwaiti Arabic with an aggressive, high-impact sales voice.
The delivery must be very energetic, urgent, confident, and persuasive, designed to force attention and trigger immediate buying decisions.
Strong, powerful marketing tone
Fast and punchy rhythm (no calm delivery)
Create urgency, FOMO, and desire
Emphasize problem → solution → result clearly
Sound like a top-performing Facebook / TikTok ad voice-over
Bold, assertive, convincing (not shy, not neutral)
Use vocal emphasis on key words and benefits
Finish with a direct, commanding call to action
Voice style:
Commercial, sales-driven, modern, active and lively Kuwaiti direct-sales voice-over tone
Goal:
Make the listener feel they need the product now, not later.`,

    'الامراتية': `Read the following text in Emarati Arabic with an aggressive, high-impact sales voice.
The delivery must be very energetic, urgent, confident, and persuasive, designed to force attention and trigger immediate buying decisions.
Strong, powerful marketing tone
Fast and punchy rhythm (no calm delivery)
Create urgency, FOMO, and desire
Emphasize problem → solution → result clearly
Sound like a top-performing Facebook / TikTok ad voice-over
Bold, assertive, convincing (not shy, not neutral)
Use vocal emphasis on key words and benefits
Finish with a direct, commanding call to action
Voice style:
Commercial, sales-driven, modern, high-impact and vibrant modern Emarati marketing tone
Goal:
Make the listener feel they need the product now, not later.`,

    'طبيعي': `Read the following text in standard native pronunciation with an aggressive, high-impact sales voice.
The delivery must be very energetic, urgent, confident, and persuasive, designed to force attention and trigger immediate buying decisions.
Strong, powerful marketing tone
Fast and punchy rhythm (no calm delivery)
Create urgency, FOMO, and desire
Emphasize problem → solution → result clearly
Sound like a top-performing Facebook / TikTok ad voice-over
Bold, assertive, convincing (not shy, not neutral)
Use vocal emphasis on key words and benefits
Finish with a direct, commanding call to action
Voice style:
Commercial, sales-driven, modern, direct-response advertising voice-over tone
Goal:
Make the listener feel they need the product now, not later.`,
  },
};

export function getPrompt(category: 'اللغات' | 'اللهجات', requested: string | undefined, fallback: string): string {
  const prompts = CORE_PROMPTS[category];
  return requested && Object.hasOwn(prompts, requested) ? prompts[requested] : prompts[fallback];
}

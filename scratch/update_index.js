const fs = require('fs');

let html = fs.readFileSync('public/index.html', 'utf8');

// 1. Update image size text
html = html.replace(
    '<i className="fas fa-images text-2xl text-gray-400 mb-1"></i>',
    '<i className="fas fa-images text-2xl text-gray-400 mb-1"></i>\n<span className="text-xs text-gray-400 font-medium">الحد الاقصى للحجم الصور 2 mb</span>'
);

// 2. Update WhatsApp links
const waText = "%D8%A7%D9%84%D8%B3%D9%84%D8%A7%D9%85%20%D8%B9%D9%84%D9%8A%D9%83%D9%85%D8%8C%20%D8%A3%D9%88%D8%AF%20%D8%A7%D9%84%D8%A7%D8%B4%D8%AA%D8%B1%D8%A7%D9%83%20%D9%81%D9%8A%20%E2%AD%90%20Vox%20Darja%20Studio.%20%D8%A3%D8%B1%D8%AC%D9%88%20%D8%AA%D8%B2%D9%88%D9%8A%D8%AF%D9%8A%20%D8%A8%D8%AA%D9%81%D8%A7%D8%B5%D9%8A%D9%84%20%D8%A7%D9%84%D8%A8%D8%A7%D9%82%D8%A7%D8%AA%D8%8C%20%D9%88%D9%85%D8%A7%20%D8%A7%D9%84%D8%B0%D9%8A%20%D8%B3%D8%A3%D8%AD%D8%B5%D9%84%20%D8%B9%D9%84%D9%8A%D9%87%D8%8C%20%D9%88%D8%B7%D8%B1%D9%8A%D9%82%D8%A9%20%D8%AA%D9%81%D8%B9%D9%8A%D9%84%20%D8%A7%D9%84%D8%A7%D8%B4%D8%AA%D8%B1%D8%A7%D9%83%D8%8C%20%D9%88%D9%83%D9%8A%D9%81%D9%8A%D8%A9%20%D8%A7%D9%84%D8%AF%D9%81%D8%B9.%20%D8%B4%D9%83%D8%B1%D9%8B%D8%A7%20%D9%84%D9%83%D9%85.";
html = html.replace(/https:\/\/wa\.me\/2130668565756/g, `https://wa.me/2130668565756?text=${waText}`);

// 3. Add FAQ before footer
const faqHtml = `
                    <div className="w-full max-w-4xl mx-auto mt-12 mb-8 flex flex-col gap-4 px-4" dir="rtl">
                        <details className="bg-[#111111] border border-[#222222] rounded-xl overflow-hidden group">
                            <summary className="flex items-center justify-between p-4 cursor-pointer list-none text-brandGold font-bold text-sm select-none">
                                <div className="flex items-center gap-3">
                                    <span className="w-8 h-8 rounded-full border border-brandGold text-brandGold flex items-center justify-center text-xs">01</span>
                                    <span>هل Vox Darja Studio مجرد موقع لتحويل النص إلى صوت؟</span>
                                </div>
                                <i className="fas fa-chevron-down text-brandGold group-open:rotate-180 transition-transform"></i>
                            </summary>
                            <div className="p-4 pt-0 text-gray-300 text-xs leading-relaxed border-t border-[#222222] mt-2 bg-[#181818]">
                                لا. Vox Darja Studio هو منصة متكاملة صُممت خصيصًا للتاجر الإلكتروني وصانع المحتوى. فهي لا تكتفي بتحويل النص إلى صوت، بل تساعدك أيضًا على كتابة النص التسويقي من صورة المنتج بالذكاء الاصطناعي (PTS)، ثم تحويله مباشرة إلى تعليق صوتي احترافي (TTS) داخل نفس المنصة، لتختصر عليك الوقت، وتقلل التكاليف، وتساعدك على إطلاق المزيد من الإعلانات واختبار المزيد من المنتجات من مكان واحد.
                            </div>
                        </details>

                        <details className="bg-[#111111] border border-[#222222] rounded-xl overflow-hidden group">
                            <summary className="flex items-center justify-between p-4 cursor-pointer list-none text-brandGold font-bold text-sm select-none">
                                <div className="flex items-center gap-3">
                                    <span className="w-8 h-8 rounded-full border border-brandGold text-brandGold flex items-center justify-center text-xs">02</span>
                                    <span>ماذا سأوفر إذا استخدمت Vox Darja Studio بدل الطريقة التقليدية؟</span>
                                </div>
                                <i className="fas fa-chevron-down text-brandGold group-open:rotate-180 transition-transform"></i>
                            </summary>
                            <div className="p-4 pt-0 text-gray-300 text-xs leading-relaxed border-t border-[#222222] mt-2 bg-[#181818]">
                                لو كنت تعتمد على الطريقة التقليدية، فقد تدفع ما بين 1000 إلى 3000 دج للحصول على تعليق صوتي واحد فقط، وقد لا ينجح المنتج من أول تجربة. أما مع Vox Darja Studio، فبنفس الميزانية تقريبًا تحصل على مئات التعليقات الصوتية، مما يمنحك حرية اختبار عدد كبير من المنتجات والإعلانات حتى تصل إلى المنتج الرابح دون استنزاف ميزانيتك.
                            </div>
                        </details>

                        <details className="bg-[#111111] border border-[#222222] rounded-xl overflow-hidden group">
                            <summary className="flex items-center justify-between p-4 cursor-pointer list-none text-brandGold font-bold text-sm select-none">
                                <div className="flex items-center gap-3">
                                    <span className="w-8 h-8 rounded-full border border-brandGold text-brandGold flex items-center justify-center text-xs">03</span>
                                    <span>هل سأسترجع قيمة اشتراكي من أول منتج ناجح؟</span>
                                </div>
                                <i className="fas fa-chevron-down text-brandGold group-open:rotate-180 transition-transform"></i>
                            </summary>
                            <div className="p-4 pt-0 text-gray-300 text-xs leading-relaxed border-t border-[#222222] mt-2 bg-[#181818]">
                                في التجارة الإلكترونية، قد يكون نجاح منتج واحد كافيًا لتغطية تكلفة الأدوات التي استخدمتها. لذلك صُممت Vox Darja Studio لتمنحك حرية اختبار عدد كبير من المنتجات والإعلانات بتكلفة منخفضة، مما يزيد من فرص وصولك إلى المنتج الرابح دون استنزاف ميزانيتك.
                            </div>
                        </details>

                        <details className="bg-[#111111] border border-[#222222] rounded-xl overflow-hidden group">
                            <summary className="flex items-center justify-between p-4 cursor-pointer list-none text-brandGold font-bold text-sm select-none">
                                <div className="flex items-center gap-3">
                                    <span className="w-8 h-8 rounded-full border border-brandGold text-brandGold flex items-center justify-center text-xs">04</span>
                                    <span>ماذا سأخسر إذا واصلت العمل بالطريقة التقليدية؟</span>
                                </div>
                                <i className="fas fa-chevron-down text-brandGold group-open:rotate-180 transition-transform"></i>
                            </summary>
                            <div className="p-4 pt-0 text-gray-300 text-xs leading-relaxed border-t border-[#222222] mt-2 bg-[#181818]">
                                الاعتماد على الطرق التقليدية يعني دفع تكلفة جديدة مع كل تعليق صوتي، وانتظار وقت أطول لتنفيذ التعديلات، وتقليل عدد المنتجات التي يمكنك اختبارها بسبب الميزانية. أما مع Vox Darja Studio، فأنت تمتلك حرية التجربة والتعديل والتوليد في أي وقت، مما يمنحك سرعة أكبر، وتكلفة أقل، وفرصًا أعلى للوصول إلى المنتج الرابح.
                            </div>
                        </details>

                        <details className="bg-[#111111] border border-[#222222] rounded-xl overflow-hidden group">
                            <summary className="flex items-center justify-between p-4 cursor-pointer list-none text-brandGold font-bold text-sm select-none">
                                <div className="flex items-center gap-3">
                                    <span className="w-8 h-8 rounded-full border border-brandGold text-brandGold flex items-center justify-center text-xs">05</span>
                                    <span>هل سأوفر الوقت باستخدام Vox Darja Studio؟</span>
                                </div>
                                <i className="fas fa-chevron-down text-brandGold group-open:rotate-180 transition-transform"></i>
                            </summary>
                            <div className="p-4 pt-0 text-gray-300 text-xs leading-relaxed border-t border-[#222222] mt-2 bg-[#181818]">
                                بالتأكيد. بدلًا من التواصل مع كاتب محتوى ثم معلق صوتي وانتظار تنفيذ التعديلات، يمكنك إنشاء النص التسويقي وتحويله إلى تعليق صوتي احترافي خلال دقائق من داخل المنصة، لتبدأ حملتك الإعلانية بسرعة أكبر.
                            </div>
                        </details>

                        <details className="bg-[#111111] border border-[#222222] rounded-xl overflow-hidden group">
                            <summary className="flex items-center justify-between p-4 cursor-pointer list-none text-brandGold font-bold text-sm select-none">
                                <div className="flex items-center gap-3">
                                    <span className="w-8 h-8 rounded-full border border-brandGold text-brandGold flex items-center justify-center text-xs">06</span>
                                    <span>ما هي طرق الدفع المتوفرة؟ وكيف يتم تفعيل الاشتراك؟</span>
                                </div>
                                <i className="fas fa-chevron-down text-brandGold group-open:rotate-180 transition-transform"></i>
                            </summary>
                            <div className="p-4 pt-0 text-gray-300 text-xs leading-relaxed border-t border-[#222222] mt-2 bg-[#181818]" style={{direction: "rtl"}}>
                                نوفر عدة وسائل دفع لتناسب جميع العملاء داخل الجزائر، وتشمل:<br/>
                                💳 RedotPay<br/>
                                📱 BaridiMob (بريدي موب)<br/>
                                🟡 Binance Pay<br/>
                                ولمنحك تجربة مريحة وسريعة، يقوم فريقنا بتفعيل اشتراكك أولًا حتى تتمكن من البدء في استخدام Vox Darja Studio دون انتظار، ثم تقوم بإتمام عملية الدفع.
                            </div>
                        </details>

                        <details className="bg-[#111111] border border-[#222222] rounded-xl overflow-hidden group">
                            <summary className="flex items-center justify-between p-4 cursor-pointer list-none text-brandGold font-bold text-sm select-none">
                                <div className="flex items-center gap-3">
                                    <span className="w-8 h-8 rounded-full border border-brandGold text-brandGold flex items-center justify-center text-xs">07</span>
                                    <span>ماذا لو واجهت مشكلة أو احتجت إلى المساعدة؟</span>
                                </div>
                                <i className="fas fa-chevron-down text-brandGold group-open:rotate-180 transition-transform"></i>
                            </summary>
                            <div className="p-4 pt-0 text-gray-300 text-xs leading-relaxed border-t border-[#222222] mt-2 bg-[#181818]">
                                لن تكون وحدك. يوفر فريق Vox Darja Studio دعمًا فنيًا 24 ساعة على 24، طوال أيام الأسبوع، لمساعدتك في حل أي مشكلة أو الإجابة عن أي استفسار يتعلق بالمنصة.<br/>
                                يمكنك التواصل معنا مباشرة عبر WhatsApp، وسنعمل على الرد في أسرع وقت ممكن لضمان استمرار عملك دون انقطاع.
                            </div>
                        </details>
                    </div>
                    <footer className="w-full text-center py-6 mt-8 border-t border-gray-200 dark:border-neutral-900">
`;

html = html.replace('<footer className="w-full text-center py-6 mt-8 border-t border-gray-200 dark:border-neutral-900">', faqHtml);

fs.writeFileSync('public/index.html', html);
console.log('index.html updated successfully');

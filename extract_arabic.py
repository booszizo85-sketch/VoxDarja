import re

with open('public/index.html', 'r', encoding='utf-8') as f:
    content = f.read()

# Match any arabic text
# This regex matches any sequence of Arabic letters, spaces, and punctuation
arabic_pattern = re.compile(r'[\u0600-\u06FF\s]+')

# We can also just look for specific JSX elements containing Arabic text
# Since regexing HTML is tough, let's just print lines with Arabic text
lines = content.split('\n')
hardcoded = []
for i, line in enumerate(lines):
    if re.search(r'[\u0600-\u06FF]', line):
        # ignore lines inside the TRANSLATIONS object (lines 95-255 roughly)
        if 95 <= i <= 350:
            continue
        hardcoded.append((i, line.strip()))

with open('arabic_lines.txt', 'w', encoding='utf-8') as f:
    for num, text in hardcoded:
        f.write(f"{num}: {text}\n")

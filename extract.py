import os
import re

base_dir = r"d:/TTS10K/fastapi-tts-app-main"
index_html_path = os.path.join(base_dir, 'index.html')

with open(index_html_path, 'r', encoding='utf-8') as f:
    content = f.read()

# Extract CSS
style_match = re.search(r'<style>([\s\S]*?)</style>', content)
css_content = style_match.group(1).strip() if style_match else ''

# Extract React Script
script_match = re.search(r'<script type="text/babel">([\s\S]*?)</script>', content)
react_script = script_match.group(1).strip() if script_match else ''

# Remove "const { useState, useEffect, useRef } = React;" and add standard imports
react_script = re.sub(r'const\s*\{\s*useState\s*,\s*useEffect\s*,\s*useRef\s*\}\s*=\s*React\s*;', '', react_script)
react_script = "import React, { useState, useEffect, useRef } from 'react';\n" + react_script

# Add export default App; if it's missing at the end and we have a root.render
react_script = re.sub(r'const\s+root\s*=\s*ReactDOM\.createRoot[^;]+;', '', react_script)
react_script = re.sub(r'root\.render\([\s\S]*?\);', '', react_script)
react_script += '\n\nexport default App;\n'

# Write src/App.jsx
src_dir = os.path.join(base_dir, 'src')
os.makedirs(src_dir, exist_ok=True)
with open(os.path.join(src_dir, 'App.jsx'), 'w', encoding='utf-8') as f:
    f.write(react_script)

# Write src/index.css
index_css = f"""@tailwind base;
@tailwind components;
@tailwind utilities;

{css_content}
"""
with open(os.path.join(src_dir, 'index.css'), 'w', encoding='utf-8') as f:
    f.write(index_css)

# Write src/main.jsx
main_jsx = """import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App.jsx';
import './index.css';

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
"""
with open(os.path.join(src_dir, 'main.jsx'), 'w', encoding='utf-8') as f:
    f.write(main_jsx)

# Create new index.html
new_index_html = """<!DOCTYPE html>
<html lang="ar" dir="rtl" class="dark" style="background-color: #0D0D0D;">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>VOX Darja Studio</title>

    <link rel="icon" type="image/png" href="https://vox-assets-bucket.oss-ap-southeast-1.aliyuncs.com/logo.png" />
    <link rel="shortcut icon" type="image/png" href="https://vox-assets-bucket.oss-ap-southeast-1.aliyuncs.com/logo.png" />
    <link rel="apple-touch-icon" href="https://vox-assets-bucket.oss-ap-southeast-1.aliyuncs.com/logo.png" />
    <meta name="description" content="VOX Darja Studio - المنصة الذكية لتوليد الهويات والنصوص الصوتية الترويجية والإعلانية بالذكاء الاصطناعي" />
    <meta property="og:title" content="VOX Darja Studio" />
    <meta property="og:description" content="توليد الهويات والنصوص الصوتية الترويجية والإعلانية بالذكاء الاصطناعي بمختلف اللهجات العربية" />
    <meta property="og:image" content="https://vox-assets-bucket.oss-ap-southeast-1.aliyuncs.com/logo.png" />

    <link href="https://fonts.googleapis.com/css2?family=Tajawal:wght@400;500;700;900&display=swap" rel="stylesheet">
    <link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.4.0/css/all.min.css">
    
    <!-- Clerk Integration -->
    <script async crossorigin="anonymous" data-clerk-publishable-key="%VITE_CLERK_PUBLISHABLE_KEY%" src="https://cdn.jsdelivr.net/npm/@clerk/clerk-js@5/dist/clerk.browser.js" type="text/javascript"></script>
</head>
<body class="bg-bgDark text-gray-200 p-4 md:p-12 min-h-screen flex flex-col justify-between dark">
    <div id="root"></div>
    <script type="module" src="/src/main.jsx"></script>
</body>
</html>
"""
with open(index_html_path, 'w', encoding='utf-8') as f:
    f.write(new_index_html)
print('Extraction complete!')

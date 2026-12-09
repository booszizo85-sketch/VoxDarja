const fs = require('fs');
const path = require('path');

const indexHtmlPath = path.join(__dirname, 'index.html');
const content = fs.readFileSync(indexHtmlPath, 'utf8');

// Extract CSS
const styleMatch = content.match(/<style>([\s\S]*?)<\/style>/);
const cssContent = styleMatch ? styleMatch[1].trim() : '';

// Extract React Script
const scriptMatch = content.match(/<script type="text\/babel">([\s\S]*?)<\/script>/);
let reactScript = scriptMatch ? scriptMatch[1].trim() : '';

// Remove "const { useState, useEffect, useRef } = React;" and add standard imports
reactScript = reactScript.replace(/const\s*{\s*useState\s*,\s*useEffect\s*,\s*useRef\s*}\s*=\s*React\s*;/g, '');
reactScript = `import React, { useState, useEffect, useRef } from 'react';\n` + reactScript;

// Add export default App; if it's missing at the end and we have a root.render
reactScript = reactScript.replace(/const\s+root\s*=\s*ReactDOM\.createRoot[^;]+;/g, '');
reactScript = reactScript.replace(/root\.render\([\s\S]*?\);/g, '');
reactScript += '\n\nexport default App;\n';

// Write src/App.jsx
fs.mkdirSync(path.join(__dirname, 'src'), { recursive: true });
fs.writeFileSync(path.join(__dirname, 'src', 'App.jsx'), reactScript);

// Write src/index.css
const indexCss = `@tailwind base;
@tailwind components;
@tailwind utilities;

${cssContent}
`;
fs.writeFileSync(path.join(__dirname, 'src', 'index.css'), indexCss);

// Write src/main.jsx
const mainJsx = `import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App.jsx';
import './index.css';

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
`;
fs.writeFileSync(path.join(__dirname, 'src', 'main.jsx'), mainJsx);

// Create new index.html
const newIndexHtml = `<!DOCTYPE html>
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
`;
fs.writeFileSync(path.join(__dirname, 'index.html'), newIndexHtml);
console.log('Extraction complete!');

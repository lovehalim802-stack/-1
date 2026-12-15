// AI 회의록 로컬 서버: node serve.js  →  http://localhost:3000
// 같은 폴더의 AI_회의록_API키.html 을 그대로 보여 줍니다 (파일을 고치면 새로고침만 하면 반영).
const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = Number(process.env.PORT) || 3000;
const FILE = path.join(__dirname, 'AI_회의록_API키.html');

http.createServer((req, res) => {
  const url = req.url.split('?')[0];
  if (url !== '/' && url !== '/index.html') {
    res.writeHead(404, {'Content-Type': 'text/plain; charset=utf-8'});
    return res.end('없는 주소입니다. http://localhost:' + PORT + '/ 로 열어 주세요.');
  }
  fs.readFile(FILE, (err, data) => {
    if (err) {
      res.writeHead(500, {'Content-Type': 'text/plain; charset=utf-8'});
      return res.end('파일을 읽지 못했습니다: ' + FILE);
    }
    res.writeHead(200, {'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store'});
    res.end(data);
  });
}).listen(PORT, '127.0.0.1', () => {
  console.log('AI 회의록: http://localhost:' + PORT + '  (끄려면 Ctrl+C)');
});

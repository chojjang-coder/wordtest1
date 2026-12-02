// 가짜 Anthropic API: 요청을 기록하고, 헤더 x-scenario 대신 이미지 크기로 시나리오를 고름
const http = require('http');
let scenario = 'ok';
const log = [];
http.createServer((req, res) => {
  let b = ''; req.on('data', c => b += c); req.on('end', () => {
    if (req.url === '/__scenario') { scenario = b; res.end('ok'); return; }
    if (req.url === '/__log') { res.end(JSON.stringify(log)); return; }
    if (req.method === 'GET' && req.url.startsWith('/v1/models/')) {   // 시작할 때의 인증 확인
      log.push({ url: req.url, auth: req.headers.authorization ? '있음' : '없음', ws: req.headers['anthropic-workspace-id'] || '' });
      if (scenario === 'needsworkspace' && req.headers['anthropic-workspace-id'] !== 'wrkspc_test01') { res.setHeader('content-type', 'application/json'); res.statusCode = 401; return res.end(JSON.stringify({ type: 'error', error: { type: 'authentication_error', message: 'Invalid bearer token' } })); }
      res.setHeader('content-type', 'application/json');
      if (scenario === 'api401' || scenario === 'modelcheck401') { res.statusCode = 401; return res.end(JSON.stringify({ type: 'error', error: { type: 'authentication_error', message: 'invalid' } })); }
      if (scenario === 'model404') { res.statusCode = 404; return res.end(JSON.stringify({ type: 'error', error: { type: 'not_found_error', message: 'model' } })); }
      return res.end(JSON.stringify({ id: decodeURIComponent(req.url.split('/v1/models/')[1]), type: 'model', display_name: 'x', created_at: '2026-01-01T00:00:00Z' }));
    }
    const body = JSON.parse(b);
    log.push({ ws: req.headers['anthropic-workspace-id'] || '', url: req.url, beta: req.headers['anthropic-beta'] || '', fallbacks: body.fallbacks, thinking: body.thinking, model: body.model, output_config: body.output_config, max_tokens: body.max_tokens,
      content_types: body.messages[0].content.map(c => c.type), media_type: body.messages[0].content[0].source?.media_type });
    const msg = (text, stop = 'end_turn') => ({ id: 'msg_1', type: 'message', role: 'assistant', model: body.model,
      content: text === null ? [] : [{ type: 'text', text }], stop_reason: stop, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } });
    res.setHeader('content-type', 'application/json');
    if (scenario === 'needsworkspace') {   // 워크스페이스 헤더가 맞아야만 인증되는 개인 키 흉내
      if (req.headers['anthropic-workspace-id'] !== 'wrkspc_test01') { res.statusCode = 401; return res.end(JSON.stringify({ type: 'error', error: { type: 'authentication_error', message: 'Invalid bearer token' } })); }
      return res.end(JSON.stringify(msg(JSON.stringify({ entries: [{ en: 'ok', ko: '확인' }] }))));
    }
    if (scenario === 'ok') return res.end(JSON.stringify(msg(JSON.stringify({ entries: [
      { en: '  achieve ', ko: '달성하다' }, { en: 'Achieve', ko: '중복' }, { en: '', ko: '빈 단어' }, { en: 'look after', ko: '' }, { en: '<b>x</b>', ko: '<img src=x onerror=alert(1)>' } ] }))));
    if (scenario === 'refusal') return res.end(JSON.stringify({ ...msg(null, 'refusal'), stop_details: { type: 'refusal', category: null } }));
    if (scenario === 'max_tokens') return res.end(JSON.stringify(msg('{"entries":[{"en":"a', 'max_tokens')));
    if (scenario === 'badjson') return res.end(JSON.stringify(msg('죄송합니다. 읽을 수 없습니다.')));
    if (scenario === 'api400') { res.statusCode = 400; return res.end(JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: 'messages.0.content.0.image.source.base64: image exceeds 5 MB maximum' } })); }
    if (scenario === 'api401') { res.statusCode = 401; return res.end(JSON.stringify({ type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } })); }
    if (scenario === 'credit') { res.statusCode = 400; return res.end(JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: 'Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits.' } })); }
    if (scenario === 'authcheck') { const ok = req.headers.authorization === 'Bearer sk-ant-api03-GOODKEY'; res.statusCode = ok ? 200 : 401;
      return res.end(JSON.stringify(ok ? msg(JSON.stringify({ entries: [{ en: 'ok', ko: '확인' }] })) : { type: 'error', error: { type: 'authentication_error', message: 'Invalid bearer token' } })); }
    if (scenario === 'api529') { res.statusCode = 529; res.setHeader('x-should-retry', 'false'); return res.end(JSON.stringify({ type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } })); }
    if (!res.writableEnded) { res.statusCode = 500; res.end(JSON.stringify({ type: 'error', error: { type: 'api_error', message: '가짜 서버: 처리되지 않은 시나리오 ' + scenario } })); }
  });
}).listen(4999, () => console.log('fake anthropic :4999'));

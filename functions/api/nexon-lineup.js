// FC Online 공식 스쿼드메이커의 공개 구단주 스쿼드를 가져온다.
const ENDPOINT = 'https://fconline.nexon.com/squadmakerapi/SquadMakerProc';
const FEED_ENDPOINT = 'https://fconline.nexon.com/squadmakerapi/SquadMakerFeedProc';
const ALLOWED = new Set(['fcalrimi.com', 'www.fcalrimi.com', 'fcalrimi.pages.dev']);
const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
});

async function official(method, values, endpoint = ENDPOINT) {
  const body = new URLSearchParams({ strMethod: method, ...values });
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded; charset=UTF-8',
      'x-requested-with': 'XMLHttpRequest',
      'referer': 'https://fconline.nexon.com/SquadMaker'
    },
    body: body.toString(),
    signal: AbortSignal.timeout(15000)
  });
  if (!response.ok) {
    throw new Error('nexon_unavailable');
  }
  const data = await response.json().catch(() => { throw new Error('nexon_unavailable'); });
  if (data?.ResultCode !== 1) {
    if (/점검|정비|maintenance|temporarily unavailable/i.test(String(data?.ResultMsg || ''))) throw new Error('nexon_unavailable');
    throw new Error(data?.ResultMsg || '스쿼드 조회 실패');
  }
  return data.ResultData || {};
}

function findSquad(source) {
  const root = typeof source === 'string' ? JSON.parse(source) : source;
  const queue = [root];
  const seen = new Set();
  while (queue.length) {
    const value = queue.shift();
    if (!value || typeof value !== 'object' || seen.has(value)) continue;
    seen.add(value);
    const players = value.players || value.Players || value.playerList || value.PlayerList;
    if (Array.isArray(players) && players.filter(player => Number(player?.spid ?? player?.pid) > 0).length >= 11) return value;
    if (queue.length < 100) queue.push(...Object.values(value).filter(item => item && typeof item === 'object'));
  }
  return null;
}

function mapPlayers(squad) {
  const source = squad.players || squad.Players || squad.playerList || squad.PlayerList || [];
  return source.map((player, index) => ({
    spid: Number(player.spid ?? player.pid),
    position: String(player.role || player.position || '').toUpperCase(),
    grade: Number(player.buildUp) || 1,
    starter: Number(player.state) === 1 || (player.state == null && index < 11),
    x: player.x == null ? null : Number(player.x),
    y: player.y == null ? null : Number(player.y),
    name: String(player.name || ''),
    season: String(player.season || ''),
    ovr: Number(player.eachOvr?.[0]) || Number(player.ovr) || 0,
    pay: Number(player.pay) || 0,
    prices: Array.isArray(player.eachPrice) ? player.eachPrice.map(value => Number(value) || 0).slice(0, 13) : []
  })).filter(player => Number.isSafeInteger(player.spid) && player.spid > 0);
}

export async function onRequestGet({ request }) {
  const site = new URL(request.url);
  const referer = request.headers.get('referer');
  const fetchSite = request.headers.get('sec-fetch-site');
  if (fetchSite === 'cross-site' || (!fetchSite && !referer)) return json({ error: '허용되지 않은 요청입니다.' }, 403);
  if (referer) {
    try { if (!ALLOWED.has(new URL(referer).hostname)) return json({ error: '허용되지 않은 요청입니다.' }, 403); }
    catch (_) { return json({ error: '허용되지 않은 요청입니다.' }, 403); }
  }
  const feedId = (site.searchParams.get('feedId') || '').trim().toUpperCase();
  const nickname = (site.searchParams.get('nickname') || '').trim();
  if (feedId) {
    if (!/^[A-Z0-9]{8,24}$/.test(feedId)) return json({ error: '스쿼드 ID를 확인해 주세요.' }, 400);
    try {
      const result = await official('feedinfo', { strFeedId: feedId }, FEED_ENDPOINT);
      const squad = findSquad(result);
      if (!squad) return json({ error: '이 ID에서 선수 정보를 찾지 못했습니다.' }, 404);
      const players = mapPlayers(squad);
      if (players.filter(player => player.starter).length !== 11) return json({ error: '이 ID에서 선발 11명을 찾지 못했습니다.' }, 404);
      return json({ nickname: `스쿼드 ID ${feedId}`, formation: squad.formation || squad.selectedFormation || '', players });
    } catch (error) {
      if (error.message === 'nexon_unavailable') return json({ error: '넥슨 점검 또는 연결 문제로 스쿼드 ID를 조회할 수 없습니다.', code: 'NEXON_UNAVAILABLE' }, 503);
      if (/찾을 수 없습니다|비공개|존재하지/.test(error.message)) return json({ error: '해당 스쿼드 ID를 찾지 못했습니다. 공홈에서 피드 공유 상태를 확인해 주세요.' }, 404);
      console.error('Official SquadMaker feed request failed', error);
      return json({ error: '스쿼드 ID를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.' }, 502);
    }
  }
  if (!nickname || nickname.length > 16 || /[\u0000-\u001f]/.test(nickname)) return json({ error: '닉네임을 확인해 주세요.' }, 400);
  try {
    const owner = await official('getownerinfo', { strCharacterName: nickname });
    const sn = Number(owner.sn);
    if (!Number.isSafeInteger(sn) || sn <= 0) return json({ error: '해당 닉네임을 찾지 못했습니다.' }, 404);
    const result = await official('getingameinfo', {
      n1TeamType: 1, n1TeamPart: 0, n4TeamSeq: 0, n8TargetNexonSN: sn
    });
    const squad = result.Squadinfo || {};
    const players = mapPlayers(squad);
    if (players.filter(player => player.starter).length !== 11) return json({ error: '게임 내 저장된 선발 스쿼드를 찾지 못했습니다.' }, 404);
    return json({ nickname: result.strCharacterName || nickname, formation: squad.formation || '', players });
  } catch (error) {
    console.error('Official SquadMaker request failed', error);
    if (error.message === 'nexon_unavailable') return json({ error: '넥슨 점검 또는 연결 문제로 내 스쿼드를 불러올 수 없습니다. 점검이 끝난 뒤 다시 시도해 주세요.', code: 'NEXON_UNAVAILABLE' }, 503);
    return json({ error: '스쿼드를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.' }, 502);
  }
}

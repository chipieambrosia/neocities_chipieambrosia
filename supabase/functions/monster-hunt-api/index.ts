const SB_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY')!;
const ADMIN_EMAIL = 'chipie.ambrosia@gmail.com';
const APP_URL = 'https://chipieambrosia.github.io/neocities_chipieambrosia/Monster_Hunt/';
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-teacher-key',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Content-Type': 'application/json; charset=utf-8',
};

type Json = Record<string, unknown>;
const DEFAULT_GRADE_CONFIG: Json = { mode: 'points', rounding: false, rules: [{ min: 0, grade: 1 }, { min: 7, grade: 2 }, { min: 9, grade: 3 }, { min: 11, grade: 4 }, { min: 13, grade: 5 }] };
function cleanGradeConfig(value: unknown): Json {
  const config = value && typeof value === 'object' && !Array.isArray(value) ? value as Json : {};
  const mode = config.mode === 'percent' ? 'percent' : config.mode === 'points' ? 'points' : '';
  if (!mode || typeof config.rounding !== 'boolean' || !Array.isArray(config.rules) || config.rules.length < 1 || config.rules.length > 10) throw new Error('Érvénytelen értékelési beállítás.');
  const rules = (config.rules as Json[]).map(rule => {
    const min = Number(rule.min), grade = Number(rule.grade);
    if (!Number.isFinite(min) || min < 0 || !Number.isInteger(grade) || grade < 1 || grade > 5) throw new Error('Érvénytelen jegyhatár.');
    return { min, grade };
  }).sort((a,b) => a.min - b.min);
  if (rules[0].min !== 0 || rules.some((rule,index) => index > 0 && rule.min === rules[index-1].min)) throw new Error('A jegyhatárok 0-val kezdődjenek, és ne legyen ismétlődő küszöb.');
  return { mode, rounding: config.rounding, rules };
}
async function gifOwnerAllowed(url: string, ownerId: string) {
  if (url.startsWith(`${SB_URL}/storage/v1/object/public/mh-gifs/${ownerId}/`)) return true;
  const rows = await db('mh_teacher_allowlist', `email=eq.${encodeURIComponent(ADMIN_EMAIL)}&select=owner_id,user_id&limit=1`);
  const adminOwner = rows?.[0]?.owner_id || rows?.[0]?.user_id;
  return !!adminOwner && url.startsWith(`${SB_URL}/storage/v1/object/public/mh-gifs/${adminOwner}/`);
}
const reply = (data: Json, status = 200) => new Response(JSON.stringify(data), { status, headers: CORS });
const fail = (message: string, status = 400) => reply({ ok: false, error: message }, status);

function adminHeaders(extra: Record<string, string> = {}) {
  return { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, ...extra };
}
async function db(table: string, query = '', init: RequestInit = {}) {
  const response = await fetch(`${SB_URL}/rest/v1/${table}${query ? `?${query}` : ''}`, {
    ...init,
    headers: adminHeaders({ 'Content-Type': 'application/json', ...(init.headers as Record<string, string> || {}) }),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`Database request failed (${response.status}): ${text.slice(0, 250)}`);
  return text ? JSON.parse(text) : null;
}
async function upsertGroupConfig(ownerId: string, groupName: string, patch: Json = {}) {
  const existing = await db('mh_group_configs', 'owner_id=eq.' + encodeURIComponent(ownerId) + '&group_name=eq.' + encodeURIComponent(groupName) + '&select=students,group_avatar_url,nickname_overrides&limit=1');
  const current = existing?.[0] || {};
  const row = { owner_id: ownerId, group_name: groupName, students: current.students || [], group_avatar_url: current.group_avatar_url || null, nickname_overrides: current.nickname_overrides || {}, ...patch, updated_at: new Date().toISOString() };
  await db('mh_group_configs', 'on_conflict=owner_id,group_name', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify(row) });
  return row;
}
async function signedInGoogleUser(req: Request) {
  const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!token) throw new Error('Sign in with Google first.');
  const authRes = await fetch(`${SB_URL}/auth/v1/user`, { headers: { apikey: ANON_KEY, Authorization: `Bearer ${token}` } });
  if (!authRes.ok) throw new Error('Google session expired. Sign in again.');
  const user = await authRes.json();
  const email = String(user.email || '').trim().toLowerCase();
  if (!email) throw new Error('The Google account must provide an email address.');
  const providers = Array.isArray(user.app_metadata?.providers) ? user.app_metadata.providers : [String(user.app_metadata?.provider || '')];
  if (!providers.includes('google')) throw new Error('Use Google sign-in for this teacher account.');
  return user;
}
async function teacher(req: Request) {
  const accessKey = req.headers.get('x-teacher-key') || '';
  if (accessKey) {
    const keyHash = await hashToken(accessKey);
    const access = await db('mh_teacher_access', `key_hash=eq.${encodeURIComponent(keyHash)}&select=owner_id&limit=1`);
    if (access?.length) return { id: access[0].owner_id, email: 'teacher-access-link' };
    throw new Error('Ez a tanári hozzáférési link már nem érvényes.');
  }
  const user = await signedInGoogleUser(req);
  const email = String(user.email || '').trim().toLowerCase();
  const allowed = await db('mh_teacher_allowlist', `email=eq.${encodeURIComponent(email)}&status=eq.accepted&select=email,owner_id&limit=1`);
  if (!allowed?.length) throw new Error('Your registration is awaiting administrator approval.');
  return { ...user, id: allowed[0].owner_id || user.id };
}
function normalize(value: string) {
  return value.normalize('NFKC').toLocaleLowerCase('en').replace(/[’‘`]/g, "'")
    .replace(/[^\p{L}\p{N}\s'-]/gu, ' ').replace(/\s+/g, ' ').trim();
}
function cleanAnswers(value: unknown, length: number) {
  if (!Array.isArray(value) || value.length !== length) throw new Error('Please answer every question.');
  return value.map((answer) => {
    if (typeof answer !== 'string' || answer.length > 500) throw new Error('Each answer must be text with a maximum of 500 characters.');
    return answer.trim();
  });
}
function calculate(items: Json[], answers: string[]) {
  const scores = items.map((item, index) => {
    const expected = [String(item.block || ''), ...(Array.isArray(item.acceptable_answers) ? item.acceptable_answers.map(String) : [])];
    const accepted = expected.flatMap(value => value.split(/\s\/\s/)).map(normalize).filter(Boolean);
    return accepted.includes(normalize(answers[index])) ? Number(item.max_points || 1) : 0;
  });
  return { scores, total: scores.reduce((sum, score) => sum + score, 0), max: items.reduce((sum, item) => sum + Number(item.max_points || 1), 0) };
}
async function hashToken(token: string) {
  const bytes = new TextEncoder().encode(token);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map(x => x.toString(16).padStart(2, '0')).join('');
}
function randomToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return [...bytes].map(x => x.toString(16).padStart(2, '0')).join('');
}
async function getAuthUserById(userId: string): Promise<Json | null> {
  const response = await fetch(`${SB_URL}/auth/v1/admin/users/${encodeURIComponent(userId)}`, { headers: adminHeaders() });
  if (!response.ok) return null;
  const payload = await response.json();
  return (payload?.user || payload) as Json;
}
async function sendAdminRegistrationEmail(email: string): Promise<boolean> {
  const apiKey = Deno.env.get('MH_REGISTRATION_RESEND_API_KEY') || '';
  if (!apiKey) {
    console.warn('Registration notice not sent: MH_REGISTRATION_RESEND_API_KEY is not configured.');
    return false;
  }
  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: 'Monster Hunt <onboarding@resend.dev>',
        to: [ADMIN_EMAIL],
        subject: 'Új tanári regisztráció – Monster Hunt',
        text: `Új tanári regisztráció érkezett a Monster Hunt rendszerbe.\n\nE-mail-cím: ${email}\n\nA regisztráció jóváhagyásához lépj be a tanári felületre: ${APP_URL}`,
      }),
    });
    if (!response.ok) {
      console.error('Registration notice email request failed with status', response.status);
      return false;
    }
    return true;
  } catch (error) {
    console.error('Registration notice email request failed:', error);
    return false;
  }
}
async function getTest(testId: string, ownerId?: string, allowClosed = false) {
  const visibilityFilter = ownerId ? `&owner_id=eq.${encodeURIComponent(ownerId)}` : allowClosed ? '' : '&status=eq.published';
  const filter = `id=eq.${encodeURIComponent(testId)}&select=*&limit=1${visibilityFilter}`;
  const rows = await db('mh_tests', filter);
  if (!rows?.length) throw new Error('This test is unavailable or closed.');
  const test = rows[0];
  const items = await db('mh_test_items', `test_id=eq.${test.id}&select=id,position,attack,block,acceptable_answers,max_points,task_label,question_type,choices,task_image_url,task_image_position&order=position.asc`);
  if (!items?.length) throw new Error('This test has no questions.');
  return { test, items: items as Json[] };
}
function publicTest(test: Json, items: Json[]) {
  return {
    id: test.id, title: test.title, group_name: test.group_name, group_avatar_url: test.group_avatar_url || '', test_type: test.test_type || 'vocab',
    instructions: test.instructions, monster_gif_url: test.monster_gif_url, banner_url: test.banner_url || '',
    max_total: items.reduce((sum, item) => sum + Number(item.max_points || 1), 0),
    student_roster: Array.isArray(test.student_roster) ? test.student_roster : [],
    questions: items.map(item => ({ id: item.id, position: item.position, attack: item.attack, max_points: item.max_points, task_label: item.task_label || 'Szókikérdezés', question_type: item.question_type || 'short', choices: Array.isArray(item.choices) ? item.choices : [], task_image_url: item.task_image_url || '', task_image_position: item.task_image_position || 'above' })),
  };
}
async function caerusiaReadToken(testId: string) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(SERVICE_KEY), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const signature = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode('monster-hunt-caerusia-readonly:' + testId));
  const binary = Array.from(new Uint8Array(signature), byte => String.fromCharCode(byte)).join('');
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}
async function ensureTeacherOwnsTest(testId: string, ownerId: string) {
  const rows = await db('mh_tests', `id=eq.${encodeURIComponent(testId)}&owner_id=eq.${encodeURIComponent(ownerId)}&select=id,status&limit=1`);
  if (!rows?.length) throw new Error('Test not found for this teacher account.');
  return rows[0];
}
async function getSubmission(submissionId: string, token: string) {
  const rows = await db('mh_submissions', `id=eq.${encodeURIComponent(submissionId)}&select=id,test_id,student_name,caerusia_nickname,answers,automatic_scores,manual_scores,automatic_total,final_total,max_total,edit_token_hash&limit=1`);
  if (!rows?.length || await hashToken(token) !== rows[0].edit_token_hash) throw new Error('This edit link is invalid.');
  return rows[0];
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('', { headers: CORS });
  try {
    const url = new URL(req.url);
    if (req.method === 'GET') {
      const action = url.searchParams.get('action') || '';
      if (action === 'get_test') {
        const { test, items } = await getTest(url.searchParams.get('test_id') || '', undefined, true);
        return reply({ ok: true, test: publicTest(test, items) });
      }
      if (action === 'get_leaderboard') {
        const { test, items } = await getTest(url.searchParams.get('test_id') || '', undefined, true);
        const submissions = await db('mh_submissions', `test_id=eq.${encodeURIComponent(String(test.id))}&select=id,student_name,final_total,max_total,submitted_at,updated_at&order=student_name.asc`);
        const hunters = submissions.length;
        const baseHp = hunters >= 6 ? 10 : 5;
        const totalHp = Math.floor(hunters * 13 + baseHp);
        const damage = submissions.reduce((sum: number, row: Json) => sum + Number(row.final_total || 0), 0);
        return reply({ ok: true, board: {
          test_id: test.id, title: test.title, group_name: test.group_name, group_avatar_url: test.group_avatar_url || '',
          monster_gif_url: test.monster_gif_url, status: test.status,
          hunters, damage, total_hp: totalHp, current_hp: Math.max(0, totalHp - damage),
          submissions: submissions.map((row: Json) => ({
            id: row.id, student_name: row.student_name, score: Number(row.final_total || 0),
            max_score: Number(row.max_total || 0), submitted_at: row.submitted_at,
          })),
        } });
      }
      if (action === 'get_submission') {
        const row = await getSubmission(url.searchParams.get('submission_id') || '', url.searchParams.get('token') || '');
        return reply({ ok: true, submission: { id: row.id, test_id: row.test_id, student_name: row.student_name, caerusia_nickname: row.caerusia_nickname || '', answers: row.answers, score: Number(row.final_total), max_score: Number(row.max_total) } });
      }
      if (action === 'get_caerusia_results') {
        const testId = url.searchParams.get('test_id') || '';
        const accessToken = url.searchParams.get('access_token') || '';
        if (!accessToken || accessToken !== await caerusiaReadToken(testId)) return fail('This Caerusia link is invalid.', 403);
        const { test, items } = await getTest(testId, undefined, true);
        const submissions = await db('mh_submissions', `test_id=eq.${encodeURIComponent(testId)}&select=id,student_name,caerusia_nickname,answers,automatic_scores,manual_scores,automatic_total,final_total,max_total,submitted_at,updated_at&order=student_name.asc`);
        const publicItems = items.map((item: Json) => ({
          id: item.id, position: item.position, attack: item.attack, block: item.block,
          max_points: item.max_points || 1, task_label: item.task_label || 'Szókikérdezés',
          question_type: item.question_type || 'short', choices: Array.isArray(item.choices) ? item.choices : [],
          task_image_url: item.task_image_url || '', task_image_position: item.task_image_position || 'above',
        }));
        const responseData = {
          ok: true,
          test: {
            id: test.id, title: test.title, group_name: test.group_name,
            group_avatar_url: test.group_avatar_url || '', banner_url: test.banner_url || '',
            test_type: test.test_type || 'vocab', student_roster: Array.isArray(test.student_roster) ? test.student_roster : [],
            instructions: test.instructions || '', grade_config: test.grade_config || null, max_total: items.reduce((sum: number, item: Json) => sum + Number(item.max_points || 1), 0),
          },
          items: publicItems,
          submissions,
        };
        return new Response(JSON.stringify(responseData), {
          status: 200,
          headers: { ...CORS, 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow' },
        });
      }
      const user = await teacher(req);
      if (action === 'list_group_configs') {
        const groups = await db('mh_group_configs', 'owner_id=eq.' + encodeURIComponent(user.id) + '&select=group_name,students,group_avatar_url,nickname_overrides,updated_at&order=group_name.asc');
        return reply({ ok: true, groups });
      }
      if (action === 'list_group_duel_links') {
        const links = await db('mh_group_duel_links', 'owner_id=eq.' + encodeURIComponent(user.id) + '&select=group_name,sheet_url,updated_at&order=group_name.asc');
        return reply({ ok: true, links });
      }
      if (action === 'list_group_banners') {
        const groupName = String(url.searchParams.get('group_name') || '').trim();
        if (!groupName) throw new Error('Válassz csoportot.');
        const banners = await db('mh_group_banners', 'owner_id=eq.' + encodeURIComponent(user.id) + '&group_name=eq.' + encodeURIComponent(groupName) + '&select=id,banner_url,created_at&order=created_at.desc');
        return reply({ ok: true, banners });
      }
      if (action === 'get_teacher_settings') {
        const rows = await db('mh_teacher_settings', `owner_id=eq.${encodeURIComponent(user.id)}&select=grade_config&limit=1`);
        return reply({ ok: true, settings: rows?.[0]?.grade_config ? cleanGradeConfig(rows[0].grade_config) : DEFAULT_GRADE_CONFIG });
      }
      if (action === 'list_gifs') {
        const source = url.searchParams.get('source') === 'admin' ? 'admin' : 'personal';
        let galleryOwner = user.id;
        if (source === 'admin') {
          const adminRows = await db('mh_teacher_allowlist', `email=eq.${encodeURIComponent(ADMIN_EMAIL)}&select=owner_id,user_id&limit=1`);
          galleryOwner = String(adminRows?.[0]?.owner_id || adminRows?.[0]?.user_id || '');
          if (!galleryOwner) throw new Error('Az admin GIF-galéria nem érhető el.');
        }
        const [tests, library] = await Promise.all([
          db('mh_tests', `owner_id=eq.${encodeURIComponent(galleryOwner)}&select=title,monster_gif_url,created_at&monster_gif_url=not.is.null&order=created_at.desc`),
          db('mh_gif_library', `owner_id=eq.${encodeURIComponent(galleryOwner)}&select=gif_url,label,created_at&order=created_at.desc`),
        ]);
        const byUrl = new Map<string, Json>();
        for (const row of library || []) byUrl.set(String(row.gif_url), { gif_url: row.gif_url, label: row.label || 'Feltöltött GIF', created_at: row.created_at });
        for (const row of tests || []) if (row.monster_gif_url && !byUrl.has(String(row.monster_gif_url))) byUrl.set(String(row.monster_gif_url), { gif_url: row.monster_gif_url, label: row.title || 'Korábbi dolgozat GIF-je', created_at: row.created_at });
        return reply({ ok: true, gifs: [...byUrl.values()] });
      }
      if (action === 'list_tests') {
        const tests = await db('mh_tests', `owner_id=eq.${user.id}&select=id,title,group_name,group_avatar_url,banner_url,test_type,source_sheet_title,source_gid,monster_gif_url,status,created_at&order=created_at.desc`);
        const ids = (tests || []).map((test: Json) => String(test.id));
        const submissions = ids.length ? await db('mh_submissions', `test_id=in.(${ids.join(',')})&select=test_id,submitted_at`) : [];
        const dates = new Map<string, Map<string, number>>();
        for (const row of submissions || []) { const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Budapest', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(row.submitted_at)); if (!dates.has(row.test_id)) dates.set(row.test_id, new Map()); const counts = dates.get(row.test_id)!; counts.set(day, (counts.get(day) || 0) + 1); }
        for (const test of tests || []) { const counts = dates.get(String(test.id)); if (!counts?.size) continue; const [day, count] = [...counts.entries()].sort((a,b) => b[1]-a[1] || b[0].localeCompare(a[0]))[0]; test.submission_date = day; test.submission_count = count; }
        return reply({ ok: true, tests });
      }
      // The Caerusia integration is teacher-only. Keep roster snapshots, raw answers and media out of these responses.
      if (action === 'caerusia_list_tests' || action === 'caerusia_get_grades') {
        const requestedGroup = (url.searchParams.get('group_name') || '').trim();
        if (!requestedGroup || requestedGroup.length > 120) return fail('Invalid group.',400);
        const groupKey = (name: unknown) => String(name || '').normalize('NFC').trim().toLowerCase().replace(/\s+/g,' ').replace(/\s*\.\s*/g,'.');
        const parts = (name: unknown) => {const k=groupKey(name), m=k.match(/\s*[-–]\s*(20\d{2})\s*[-/]\s*(20\d{2})$/);return m?[k.slice(0,m.index).trim(),m[1]+m[2]]:[k,''];};
        const requested = parts(requestedGroup);
        const matches = (name: unknown) => {const actual=parts(name);return !!actual[0]&&actual[0]===requested[0]&&(!actual[1]||!requested[1]||actual[1]===requested[1]);};
        const owner = encodeURIComponent(user.id);
        const fields = 'id,title,group_name,created_at,status';
        if (action === 'caerusia_list_tests') {
          const tests = await db('mh_tests', `owner_id=eq.${owner}&select=${fields}&order=created_at.desc`);
          return reply({ ok: true, tests: (tests || []).filter((t: Json) => matches(t.group_name)) });
        }
        const testId = url.searchParams.get('test_id') || '';
        if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(testId)) return fail('Invalid test ID.',400);
        const tests = await db('mh_tests', `id=eq.${encodeURIComponent(testId)}&owner_id=eq.${owner}&select=${fields}&limit=1`);
        const test = tests?.[0];
        if (!test || !matches(test.group_name)) return fail('No test for this teacher and group.',404);
        const rows = await db('mh_submissions', `test_id=eq.${testId}&select=student_name,caerusia_nickname,final_total,max_total,updated_at,submitted_at&order=updated_at.desc,submitted_at.desc,id.desc`);
        const seen = new Set<string>();
        const grades: Json[] = [];
        for (const row of rows || []) {
          const name = String(row.student_name || '').trim();
          const nameKey = name.normalize('NFC').toLowerCase().replace(/\s+/g,' ');
          const score = Number(row.final_total), max = Number(row.max_total);
          if (!nameKey || seen.has(nameKey) || !Number.isFinite(score) || !Number.isFinite(max) || max <= 0) continue;
          seen.add(nameKey);
          const rounded = Math.round(score); // Use the same thresholds as Monster Hunt's teacher review.
          const grade = rounded>=13?5:rounded>=11?4:rounded>=9?3:rounded>=7?2:1;
          grades.push({ student_name: name, caerusia_nickname: row.caerusia_nickname || '', grade });
        }
        return reply({ok:true,test,grades});
      }
      if (action === 'get_results') {
        const testId = url.searchParams.get('test_id') || '';
        await ensureTeacherOwnsTest(testId, user.id);
        const { test, items } = await getTest(testId, user.id);
        const submissions = await db('mh_submissions', `test_id=eq.${encodeURIComponent(testId)}&select=id,student_name,caerusia_nickname,answers,automatic_scores,manual_scores,automatic_total,final_total,max_total,submitted_at,updated_at&order=submitted_at.desc`);
        return reply({ ok: true, test: { id: test.id, title: test.title, group_name: test.group_name, group_avatar_url: test.group_avatar_url || '', banner_url: test.banner_url || '', test_type: test.test_type || 'vocab', student_roster: Array.isArray(test.student_roster) ? test.student_roster : [], instructions: test.instructions || '', source_sheet_url: test.source_sheet_url || '', source_sheet_title: test.source_sheet_title || '', source_gid: test.source_gid ?? null, grade_config: test.grade_config || null, monster_gif_url: test.monster_gif_url || '' }, items, submissions });
      }
      throw new Error('Unknown action.');
    }
    if (req.method !== 'POST') return fail('Method not allowed.', 405);
    const body = await req.json() as Json;
    const action = String(body.action || '');
    if (action === 'register_teacher') {
      const user = await signedInGoogleUser(req);
      const email = String(user.email).trim().toLowerCase();
      const existing = await db('mh_teacher_allowlist', `email=eq.${encodeURIComponent(email)}&select=email,status,owner_id,user_id,notification_sent_at,created_at&limit=1`);
      if (email === ADMIN_EMAIL) {
        const ownerId = existing?.[0]?.owner_id || user.id;
        await db('mh_teacher_allowlist', 'on_conflict=email', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify({ email, status: 'accepted', user_id: user.id, owner_id: ownerId }) });
        return reply({ ok: true, email, status: 'accepted', is_admin: true });
      }
      if (!existing?.length) {
        await db('mh_teacher_allowlist', 'on_conflict=email', { method: 'POST', headers: { Prefer: 'resolution=ignore-duplicates,return=minimal' }, body: JSON.stringify({ email, status: 'pending', user_id: user.id }) });
      } else if (existing[0].user_id !== user.id) {
        await db('mh_teacher_allowlist', `email=eq.${encodeURIComponent(email)}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ user_id: user.id }) });
      }
      const current = await db('mh_teacher_allowlist', `email=eq.${encodeURIComponent(email)}&select=email,status,owner_id,user_id,created_at,notification_sent_at&limit=1`);
      const account = current?.[0];
      if (account?.status === 'pending') {
        const authUser = await getAuthUserById(user.id);
        const firstLogin = Date.parse(String(account.created_at || ''));
        const latestLogin = Date.parse(String(authUser?.last_sign_in_at || ''));
        if (Number.isFinite(firstLogin) && Number.isFinite(latestLogin) && latestLogin > firstLogin) {
          await db('mh_teacher_allowlist', `email=eq.${encodeURIComponent(email)}&status=eq.pending`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ status: 'accepted', owner_id: user.id }) });
          account.status = 'accepted';
          account.owner_id = user.id;
        }
      }
      if (account && !account.notification_sent_at) {
        const sent = await sendAdminRegistrationEmail(email);
        if (sent) {
          await db('mh_teacher_allowlist', `email=eq.${encodeURIComponent(email)}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ notification_sent_at: new Date().toISOString() }) });
        }
      }
      return reply({ ok: true, email, status: account?.status || 'pending', is_admin: false });
    }
    if (action === 'submit') {
      const testId = String(body.test_id || '');
      const { test, items } = await getTest(testId);
      const answers = cleanAnswers(body.answers, items.length);
      const studentName = String(body.student_name || '').trim();
      if (!studentName || studentName.length > 120) throw new Error('Enter your name.');
      const roster = Array.isArray(test.student_roster) ? test.student_roster as Json[] : [];
      const rosterStudent = roster.find(student => String(student.name || '') === studentName);
      if (roster.length && !rosterStudent) throw new Error('Válaszd ki a nevedet a csoport névsorából.');
      const nickname = rosterStudent ? String(rosterStudent.nickname || '').trim().slice(0, 80) : String(body.caerusia_nickname || '').trim().slice(0, 80);
      const score = calculate(items, answers);
      const token = randomToken();
      const tokenHash = await hashToken(token);
      const rows = await db('mh_submissions', '', { method: 'POST', headers: { Prefer: 'return=representation' }, body: JSON.stringify({
        test_id: test.id, student_name: studentName, caerusia_nickname: nickname, answers, automatic_scores: score.scores,
        manual_scores: {}, automatic_total: score.total, final_total: score.total,
        max_total: score.max, edit_token_hash: tokenHash,
      }) });
      const saved = rows[0];
      return reply({ ok: true, submission_id: saved.id, edit_token: token, score: score.total, max_score: score.max });
    }
    if (action === 'edit_submission') {
      const token = String(body.token || '');
      const submission = await getSubmission(String(body.submission_id || ''), token);
      const { test, items } = await getTest(String(submission.test_id));
      if (test.status !== 'published') throw new Error('This test has been closed.');
      const studentName = String(body.student_name || submission.student_name).trim();
      if (!studentName || studentName.length > 120) throw new Error('Enter your name.');
      const roster = Array.isArray(test.student_roster) ? test.student_roster as Json[] : [];
      const rosterStudent = roster.find(student => String(student.name || '') === studentName);
      if (roster.length && !rosterStudent) throw new Error('Válaszd ki a nevedet a csoport névsorából.');
      const nickname = rosterStudent ? String(rosterStudent.nickname || '').trim().slice(0, 80) : String(body.caerusia_nickname || submission.caerusia_nickname || '').trim().slice(0, 80);
      const answers = cleanAnswers(body.answers, items.length);
      const score = calculate(items, answers);
      await db('mh_submission_revisions', '', { method: 'POST', body: JSON.stringify({ submission_id: submission.id, actor: 'student', old_answers: submission.answers, old_manual_scores: submission.manual_scores, old_final_total: submission.final_total }) });
      await db('mh_submissions', `id=eq.${encodeURIComponent(submission.id)}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ student_name: studentName, caerusia_nickname: nickname, answers, automatic_scores: score.scores, manual_scores: {}, automatic_total: score.total, final_total: score.total, updated_at: new Date().toISOString() }) });
      return reply({ ok: true, score: score.total, max_score: score.max });
    }
    const user = await teacher(req);
    if (action === 'save_teacher_settings') {
      const config = cleanGradeConfig(body.grade_config);
      await db('mh_teacher_settings', 'on_conflict=owner_id', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify({ owner_id: user.id, grade_config: config, updated_at: new Date().toISOString() }) });
      return reply({ ok: true, settings: config });
    }
    if (action === 'teacher_profile') {
      const email = String(user.email || '').trim().toLowerCase();
      const isAdmin = email === ADMIN_EMAIL;
      if (isAdmin) await db('mh_teacher_allowlist', `email=eq.${encodeURIComponent(ADMIN_EMAIL)}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ owner_id: user.id, status: 'accepted' }) });
      return reply({ ok: true, email, is_admin: isAdmin });
    }
    if (action === 'list_teacher_accounts' || action === 'accept_teacher') {
      const email = String(user.email || '').trim().toLowerCase();
      if (email !== ADMIN_EMAIL) throw new Error('Only the Monster Hunt administrator can approve registrations.');
      if (action === 'list_teacher_accounts') {
        const rows = await db('mh_teacher_allowlist', 'select=email,status,user_id,created_at&order=status.desc,email.asc');
        const accounts = await Promise.all((rows || []).map(async (account: Json) => {
          const authUser = account.user_id ? await getAuthUserById(String(account.user_id)) : null;
          let status = String(account.status || 'pending');
          const firstLogin = Date.parse(String(account.created_at || ''));
          const latestLogin = Date.parse(String(authUser?.last_sign_in_at || ''));
          if (status === 'pending' && account.user_id && Number.isFinite(firstLogin) && Number.isFinite(latestLogin) && latestLogin > firstLogin) {
            await db('mh_teacher_allowlist', `email=eq.${encodeURIComponent(String(account.email))}&status=eq.pending`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ status: 'accepted', owner_id: account.user_id }) });
            status = 'accepted';
          }
          return { email: account.email, status, last_sign_in_at: authUser?.last_sign_in_at || null };
        }));
        return reply({ ok: true, accounts, email_notifications_enabled: Boolean(Deno.env.get('MH_REGISTRATION_RESEND_API_KEY')) });
      }
      const targetEmail = String(body.email || '').trim().toLowerCase();
      if (!targetEmail || targetEmail === ADMIN_EMAIL) throw new Error('This account cannot be approved.');
      const target = await db('mh_teacher_allowlist', `email=eq.${encodeURIComponent(targetEmail)}&status=eq.pending&select=email,user_id&limit=1`);
      const targetOwnerId = String(target?.[0]?.user_id || '');
      if (!targetOwnerId) throw new Error('The registered Google account was not found. Ask the teacher to sign in again.');
      const approved = await db('mh_teacher_allowlist', `email=eq.${encodeURIComponent(targetEmail)}&status=eq.pending`, { method: 'PATCH', headers: { Prefer: 'return=representation' }, body: JSON.stringify({ status: 'accepted', owner_id: targetOwnerId }) });
      if (!approved?.length) throw new Error('No pending registration was found for this email.');
      return reply({ ok: true, email: targetEmail, status: 'accepted' });
    }
    if (action === 'create_caerusia_results_link') {
      const testId = String(body.test_id || '');
      await ensureTeacherOwnsTest(testId, user.id);
      return reply({ ok: true, access_token: await caerusiaReadToken(testId) });
    }
    if (action === 'update_test') {
      const testId = String(body.test_id || '');
      const { test } = await getTest(testId, user.id, true);
      const title = String(body.title || '').trim();
      const group = String(body.group_name || '').trim();
      const testType = String(test.test_type || 'vocab');
      const sourceUrl = String(body.source_sheet_url || '').trim();
      const sourceTitle = String(body.source_sheet_title || '').trim();
      const sourceGid = body.source_gid === null || body.source_gid === undefined || body.source_gid === '' ? null : Number(body.source_gid);
      const groupAvatarUrl = String(body.group_avatar_url || test.group_avatar_url || '').trim();
      const bannerUrl = String(body.banner_url || '').trim();
      const monsterGifUrl = String(body.monster_gif_url || '').trim();
      const items = Array.isArray(body.items) ? body.items as Json[] : [];
      if (!title || title.length > 160) throw new Error('Adj meg egy legfeljebb 160 karakteres dolgozatnevet.');
      if (testType === 'vocab' && (!/^https:\/\/docs\.google\.com\/spreadsheets\/d\/[\w-]+/.test(sourceUrl) || !sourceTitle || !Number.isSafeInteger(sourceGid))) throw new Error('A Duel List forrásadatai hiányoznak.');
      if (monsterGifUrl && !(await gifOwnerAllowed(monsterGifUrl, user.id))) throw new Error('Csak a saját vagy az admin alapértelmezett galéria GIF-jét választhatod.');
      if (groupAvatarUrl && !groupAvatarUrl.startsWith(SB_URL + '/storage/v1/object/public/mh-group-avatars/' + user.id + '/groups/')) throw new Error('Érvénytelen csoportkép.');
      if (bannerUrl && !bannerUrl.startsWith(SB_URL + '/storage/v1/object/public/mh-group-avatars/' + user.id + '/banners/')) throw new Error('Érvénytelen csoportbanner.');
      if (items.length < 1 || items.length > 15) throw new Error('Egy dolgozat 1–15 kérdésből állhat.');
      if (items.some(item => !String(item.task_label || '').trim() || !String(item.attack || '').trim() || !String(item.block || '').trim() || !['short','multiple_choice'].includes(String(item.question_type || 'short')) || (String(item.question_type)==='multiple_choice' && (!Array.isArray(item.choices) || item.choices.length < 2 || !item.choices.some((choice: unknown) => String(choice).trim().toLocaleLowerCase('hu') === String(item.block).trim().toLocaleLowerCase('hu')))))) throw new Error('Ellenőrizd a feladatokat, kérdéseket, válaszokat és a feleletválasztós opciókat.');
      const roster = Array.isArray(body.student_roster) ? body.student_roster.slice(0, 100).map((student: Json) => ({ name: String(student.name || '').trim().slice(0, 120), nickname: String(student.nickname || '').trim().slice(0, 80) })).filter((student: Json) => student.name) : [];
      await db('mh_tests', 'id=eq.' + encodeURIComponent(testId) + '&owner_id=eq.' + encodeURIComponent(user.id), { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ title, group_name: group, group_avatar_url: groupAvatarUrl || null, banner_url: bannerUrl || null, student_roster: roster, instructions: String(body.instructions || '').slice(0, 2000), source_sheet_url: sourceUrl || null, source_sheet_title: sourceTitle || null, source_gid: sourceGid, grade_config: body.grade_config || test.grade_config || null, monster_gif_url: monsterGifUrl || null, updated_at: new Date().toISOString() }) });
      const itemRows = items.map((item, index) => {
        const block = String(item.block || '').trim();
        return { position: index + 1, attack: String(item.attack || '').trim(), block, acceptable_answers: block.split(/\s\/\s/).map(x => x.trim()).filter(Boolean), max_points: Number(item.max_points || 1), task_label: String(item.task_label || '').trim().slice(0, 500), question_type: String(item.question_type || 'short'), choices: Array.isArray(item.choices) ? item.choices.map(String).map(x => x.trim()).filter(Boolean).slice(0, 20) : [], task_image_url: String(item.task_image_url || '').startsWith(SB_URL + '/storage/v1/object/public/mh-group-avatars/' + user.id + '/questions/') ? String(item.task_image_url) : null, task_image_position: ['left','right','above','below'].includes(String(item.task_image_position)) ? String(item.task_image_position) : 'above' };
      });
      await db('rpc/mh_replace_test_items', '', { method: 'POST', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ p_test_id: testId, p_items: itemRows }) });
      const submissions = await db('mh_submissions', 'test_id=eq.' + encodeURIComponent(testId) + '&select=id,answers,manual_scores,final_total');
      for (const submission of submissions || []) {
        await db('mh_submission_revisions', '', { method: 'POST', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ submission_id: submission.id, actor: 'teacher', old_answers: submission.answers, old_manual_scores: submission.manual_scores || {}, old_final_total: submission.final_total }) });
        const score = calculate(itemRows, Array.isArray(submission.answers) ? submission.answers : []);
        await db('mh_submissions', 'id=eq.' + encodeURIComponent(submission.id), { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ automatic_scores: score.scores, automatic_total: score.total, final_total: score.total, max_total: score.max, manual_scores: {} }) });
      }
      return reply({ ok: true, test_id: testId, questions: itemRows.length, regraded_submissions: (submissions || []).length });
    }
    if (action === 'create_test') {
      const title = String(body.title || '').trim();
      const group = String(body.group_name || '').trim();
      const testType = String(body.test_type || 'vocab') === 'custom' ? 'custom' : 'vocab';
      const sheetUrl = String(body.source_sheet_url || '').trim();
      const sheetTitle = String(body.source_sheet_title || '').trim();
      const gid = body.source_gid === null || body.source_gid === undefined || body.source_gid === '' ? null : Number(body.source_gid);
      const monsterGifUrl = String(body.monster_gif_url || '').trim();
      const groupAvatarUrl = String(body.group_avatar_url || '').trim();
      const bannerUrl = String(body.banner_url || '').trim();
      const items = Array.isArray(body.items) ? body.items as Json[] : [];
      if (title.length < 1 || title.length > 160) throw new Error('Give the test a title.');
      if (testType === 'vocab' && !/^https:\/\/docs\.google\.com\/spreadsheets\/d\/[\w-]+/.test(sheetUrl)) throw new Error('Use a Google Sheets link.');
      if (monsterGifUrl && !(await gifOwnerAllowed(monsterGifUrl, user.id))) throw new Error('Choose a GIF from your own or the administrator default gallery.');
      if (groupAvatarUrl && !groupAvatarUrl.startsWith(`${SB_URL}/storage/v1/object/public/mh-group-avatars/${user.id}/groups/`)) throw new Error('Choose a group avatar uploaded by this teacher account.');
      if (bannerUrl && !bannerUrl.startsWith(`${SB_URL}/storage/v1/object/public/mh-group-avatars/${user.id}/banners/`)) throw new Error('Choose a banner uploaded by this teacher account.');
      if (items.length < 1 || items.length > 15) throw new Error('A test must contain between 1 and 15 questions.');
      if (testType === 'vocab' && (!sheetTitle || !Number.isSafeInteger(gid))) throw new Error('Choose a Duel List tab.');
      if (testType === 'custom' && items.some(item => !String(item.task_label || '').trim() || !String(item.attack || '').trim() || !String(item.block || '').trim() || !['short','multiple_choice'].includes(String(item.question_type || 'short')) || (String(item.question_type)==='multiple_choice' && (!Array.isArray(item.choices) || item.choices.length < 2 || !item.choices.some((choice: unknown) => String(choice).trim().toLocaleLowerCase('hu') === String(item.block).trim().toLocaleLowerCase('hu')))))) throw new Error('Every custom question needs an instruction, question, correct answer, and valid options.');
      const testRows = await db('mh_tests', '', { method: 'POST', headers: { Prefer: 'return=representation' }, body: JSON.stringify({
        owner_id: user.id, title, group_name: group, group_avatar_url: groupAvatarUrl || null, banner_url: bannerUrl || null, test_type: testType, student_roster: Array.isArray(body.student_roster) ? body.student_roster.slice(0, 100) : [], instructions: String(body.instructions || '').slice(0, 2000),
        source_sheet_url: sheetUrl, source_sheet_title: sheetTitle, source_gid: gid, grade_config: body.grade_config || {mode:'points',rounding:false,rules:[{min:0,grade:1},{min:7,grade:2},{min:9,grade:3},{min:11,grade:4},{min:13,grade:5}]},
        status: 'published', monster_gif_url: monsterGifUrl || null,
      }) });
      const test = testRows[0];
      const itemRows = items.map((item, index) => {
        const block = String(item.block || '').trim();
        return { test_id: test.id, position: index + 1, attack: String(item.attack || '').trim(), block,
          acceptable_answers: block.split(/\s\/\s/).map(x => x.trim()).filter(Boolean), max_points: Number(item.max_points || 1),
          task_label: String(item.task_label || (testType === 'vocab' ? 'Szókikérdezés' : 'Feladat')).trim().slice(0, 500),
          question_type: String(item.question_type || 'short'), choices: Array.isArray(item.choices) ? item.choices.map(String).map(x => x.trim()).filter(Boolean).slice(0, 20) : [], task_image_url: String(item.task_image_url || '').startsWith(`${SB_URL}/storage/v1/object/public/mh-group-avatars/${user.id}/questions/`) ? String(item.task_image_url) : null, task_image_position: ['left','right','above','below'].includes(String(item.task_image_position)) ? String(item.task_image_position) : 'above' };
      });
      try {
        await db('mh_test_items', '', { method: 'POST', headers: { Prefer: 'return=minimal' }, body: JSON.stringify(itemRows) });
      } catch (error) {
        await db('mh_tests', `id=eq.${encodeURIComponent(test.id)}`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
        throw error;
      }
      return reply({ ok: true, test: { id: test.id, title: test.title } });
    }
    if (action === 'upload_task_image') {
      const testId = String(body.test_id || '');
      await ensureTeacherOwnsTest(testId, user.id);
      const dataUrl = String(body.data_url || '');
      const match = dataUrl.match(/^data:image\/(png|jpeg|webp|gif);base64,([A-Za-z0-9+/=]+)$/);
      if (!match) throw new Error('PNG, JPEG, WebP vagy GIF képet válassz.');
      const extension = match[1] === 'jpeg' ? 'jpg' : match[1];
      const mimeType = `image/${match[1]}`;
      const binary = atob(match[2]);
      if (binary.length > 5 * 1024 * 1024) throw new Error('A feladat képe legfeljebb 5 MB lehet.');
      const positions = Array.isArray(body.positions) ? body.positions.map(Number).filter(n => Number.isInteger(n) && n >= 1 && n <= 15) : [];
      const imagePosition = String(body.image_position || 'above');
      if (!positions.length || !['left','right','above','below'].includes(imagePosition)) throw new Error('Érvénytelen képpozíció vagy feladat.');
      const bytes = Uint8Array.from(binary, c => c.charCodeAt(0));
      const path = `${user.id}/questions/${crypto.randomUUID()}.${extension}`;
      const upload = await fetch(`${SB_URL}/storage/v1/object/mh-group-avatars/${path}`, { method: 'POST', headers: adminHeaders({ 'Content-Type': mimeType, 'x-upsert': 'true' }), body: bytes });
      if (!upload.ok) throw new Error('A feladatkép feltöltése nem sikerült.');
      const publicUrl = `${SB_URL}/storage/v1/object/public/mh-group-avatars/${path}`;
      await db('mh_test_items', `test_id=eq.${encodeURIComponent(testId)}&position=in.(${positions.join(',')})`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ task_image_url: publicUrl, task_image_position: imagePosition }) });
      return reply({ ok: true, image_url: publicUrl });
    }
    if (action === 'upload_group_banner') {
      const groupName = String(body.group_name || '').trim();
      if (!groupName || groupName.length > 120) throw new Error('Válassz érvényes csoportot.');
      const dataUrl = String(body.data_url || '');
      const match = dataUrl.match(/^data:image\/(png|jpeg|webp|gif);base64,([A-Za-z0-9+/=]+)$/);
      if (!match) throw new Error('PNG, JPEG, WebP vagy GIF bannert válassz.');
      const extension = match[1] === 'jpeg' ? 'jpg' : match[1];
      const mimeType = `image/${match[1]}`;
      const binary = atob(match[2]);
      if (binary.length > 5 * 1024 * 1024) throw new Error('A banner legfeljebb 5 MB lehet.');
      const bytes = Uint8Array.from(binary, c => c.charCodeAt(0));
      const path = `${user.id}/banners/${crypto.randomUUID()}.${extension}`;
      const upload = await fetch(`${SB_URL}/storage/v1/object/mh-group-avatars/${path}`, { method: 'POST', headers: adminHeaders({ 'Content-Type': mimeType, 'x-upsert': 'true' }), body: bytes });
      if (!upload.ok) throw new Error('A banner feltöltése nem sikerült.');
      const publicUrl = `${SB_URL}/storage/v1/object/public/mh-group-avatars/${path}`;
      const rows = await db('mh_group_banners', '', { method: 'POST', headers: { Prefer: 'return=representation' }, body: JSON.stringify({ owner_id: user.id, group_name: groupName, banner_url: publicUrl }) });
      return reply({ ok: true, id: rows[0].id, group_name: groupName, banner_url: publicUrl });
    }
    if (action === 'delete_group_banner') {
      const bannerId = String(body.banner_id || '').trim();
      if (!bannerId) throw new Error('Hiányzik a törlendő banner azonosítója.');
      const rows = await db('mh_group_banners', `id=eq.${encodeURIComponent(bannerId)}&owner_id=eq.${encodeURIComponent(user.id)}&select=id,banner_url`);
      if (!rows?.length) throw new Error('A banner nem található a csoport galériájában.');
      const bannerUrl = String(rows[0].banner_url || '');
      await db('mh_group_banners', `id=eq.${encodeURIComponent(bannerId)}&owner_id=eq.${encodeURIComponent(user.id)}`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
      const usedByTests = await db('mh_tests', `owner_id=eq.${encodeURIComponent(user.id)}&banner_url=eq.${encodeURIComponent(bannerUrl)}&select=id&limit=1`);
      const marker = '/storage/v1/object/public/mh-group-avatars/';
      const storagePath = bannerUrl.includes(marker) ? decodeURIComponent(bannerUrl.split(marker)[1]) : '';
      if (!usedByTests?.length && storagePath.startsWith(`${user.id}/banners/`)) {
        const removal = await fetch(`${SB_URL}/storage/v1/object/mh-group-avatars`, { method: 'DELETE', headers: adminHeaders({ 'Content-Type': 'application/json' }), body: JSON.stringify({ prefixes: [storagePath] }) });
        if (!removal.ok) console.error('Banner gallery record removed, but storage cleanup failed:', await removal.text());
      }
      return reply({ ok: true, retained_for_existing_tests: !!usedByTests?.length });
    }
    if (action === 'save_group_configs') {
      if (!Array.isArray(body.groups) || body.groups.length > 100) throw new Error('Érvénytelen csoportlista.');
      const rows = (body.groups as Json[]).map((config) => {
        const groupName = String(config.group_name || '').trim();
        if (!groupName || groupName.length > 120 || !Array.isArray(config.students) || config.students.length > 100) throw new Error('Ellenőrizd a csoport nevét és névsorát.');
        const students = (config.students as Json[]).map((student) => {
          const name = String(student.name || '').trim();
          const nickname = String(student.nickname || '').trim();
          if (!name || name.length > 120 || nickname.length > 80) throw new Error('Ellenőrizd a csoport névsorát és beceneveit.');
          return { name, nickname };
        });
        const avatar = String(config.group_avatar_url || '').trim();
        if (avatar && !avatar.startsWith(`${SB_URL}/storage/v1/object/public/mh-group-avatars/${user.id}/groups/`)) throw new Error('Érvénytelen csoportkép.');
        const incomingOverrides = config.nickname_overrides && typeof config.nickname_overrides === 'object' && !Array.isArray(config.nickname_overrides) ? config.nickname_overrides as Json : {};
        const overrides: Json = {};
        for (const [student, nickname] of Object.entries(incomingOverrides)) {
          const name = String(student).trim(); const value = String(nickname || '').trim();
          if (name && name.length <= 120 && value.length <= 80 && value) overrides[name] = value;
        }
        return { owner_id: user.id, group_name: groupName, students, group_avatar_url: avatar || null, nickname_overrides: overrides, updated_at: new Date().toISOString() };
      });
      if (rows.length) await db('mh_group_configs', 'on_conflict=owner_id,group_name', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify(rows) });
      return reply({ ok: true, saved: rows.length });
    }
    if (action === 'save_group_config') {
      const groupName = String(body.group_name || '').trim();
      if (!groupName || groupName.length > 120) throw new Error('Válassz érvényes csoportot.');
      if (!Array.isArray(body.students) || body.students.length > 100) throw new Error('A névsor legfeljebb 100 diákot tartalmazhat.');
      const students = body.students.map((student: Json) => {
        const name = String(student.name || '').trim();
        const nickname = String(student.nickname || '').trim();
        if (!name || name.length > 120 || nickname.length > 80) throw new Error('Ellenőrizd a csoport névsorát és beceneveit.');
        return { name, nickname };
      });
      const avatar = String(body.group_avatar_url || '').trim();
      if (avatar && !avatar.startsWith(`${SB_URL}/storage/v1/object/public/mh-group-avatars/${user.id}/groups/`)) throw new Error('Érvénytelen csoportkép.');
      const incomingOverrides = body.nickname_overrides && typeof body.nickname_overrides === 'object' && !Array.isArray(body.nickname_overrides) ? body.nickname_overrides as Json : {};
      const overrides: Json = {};
      for (const [student, nickname] of Object.entries(incomingOverrides)) {
        const name = String(student).trim(); const value = String(nickname || '').trim();
        if (name && name.length <= 120 && value.length <= 80 && value) overrides[name] = value;
      }
      await upsertGroupConfig(user.id, groupName, { students, group_avatar_url: avatar || null, nickname_overrides: overrides });
      return reply({ ok: true, group_name: groupName });
    }
    if (action === 'delete_group_config') {
      const groupName = String(body.group_name || '').trim();
      if (!groupName) throw new Error('Válassz csoportot.');
      const filter = 'owner_id=eq.' + encodeURIComponent(user.id) + '&group_name=eq.' + encodeURIComponent(groupName);
      await db('mh_group_configs', filter, { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
      await db('mh_group_duel_links', filter, { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
      await db('mh_group_banners', filter, { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
      return reply({ ok: true });
    }
    if (action === 'save_group_duel_link') {
      const groupName = String(body.group_name || '').trim();
      const sheetUrl = String(body.sheet_url || '').trim();
      if (!groupName || groupName.length > 120) throw new Error('Válassz érvényes csoportot.');
      if (sheetUrl && !/^https:\/\/docs\.google\.com\/spreadsheets\/d\/[\w-]+(?:\/|\?|#|$)/.test(sheetUrl)) throw new Error('Adj meg érvényes Google Sheet-linket.');
      const filter = 'owner_id=eq.' + encodeURIComponent(user.id) + '&group_name=eq.' + encodeURIComponent(groupName);
      if (!sheetUrl) {
        await db('mh_group_duel_links', filter, { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
        return reply({ ok: true, deleted: true });
      }
      await db('mh_group_duel_links', 'on_conflict=owner_id,group_name', {
        method: 'POST',
        headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify({ owner_id: user.id, group_name: groupName, sheet_url: sheetUrl, updated_at: new Date().toISOString() }),
      });
      return reply({ ok: true, group_name: groupName, sheet_url: sheetUrl });
    }
    if (action === 'rename_group_banners') {
      const oldGroup = String(body.old_group_name || '').trim();
      const groupName = String(body.group_name || '').trim();
      if (!oldGroup || !groupName || groupName.length > 120) throw new Error('Érvénytelen csoportnév.');
      const oldFilter = 'owner_id=eq.' + encodeURIComponent(user.id) + '&group_name=eq.' + encodeURIComponent(oldGroup);
      await db('mh_group_banners', oldFilter, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ group_name: groupName }) });
      await db('mh_group_duel_links', oldFilter, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ group_name: groupName }) });
      await db('mh_group_configs', oldFilter, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ group_name: groupName, updated_at: new Date().toISOString() }) });
      await db('mh_tests', 'owner_id=eq.' + encodeURIComponent(user.id) + '&group_name=eq.' + encodeURIComponent(oldGroup), { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ group_name: groupName }) });
      return reply({ ok: true });
    }
    if (action === 'upload_group_avatar') {
      const groupName = String(body.group_name || '').trim();
      if (!groupName || groupName.length > 120) throw new Error('Válassz érvényes csoportot.');
      const dataUrl = String(body.data_url || '');
      const match = dataUrl.match(/^data:image\/(png|jpeg|webp|gif);base64,([A-Za-z0-9+/=]+)$/);
      if (!match) throw new Error('PNG, JPEG, WebP vagy GIF képet válassz.');
      const extension = match[1] === 'jpeg' ? 'jpg' : match[1];
      const mimeType = `image/${match[1]}`;
      const binary = atob(match[2]);
      if (binary.length > 5 * 1024 * 1024) throw new Error('A csoportkép legfeljebb 5 MB lehet.');
      const bytes = Uint8Array.from(binary, c => c.charCodeAt(0));
      const path = `${user.id}/groups/${crypto.randomUUID()}.${extension}`;
      const upload = await fetch(`${SB_URL}/storage/v1/object/mh-group-avatars/${path}`, { method: 'POST', headers: adminHeaders({ 'Content-Type': mimeType, 'x-upsert': 'true' }), body: bytes });
      if (!upload.ok) throw new Error('A csoportkép feltöltése nem sikerült.');
      const publicUrl = `${SB_URL}/storage/v1/object/public/mh-group-avatars/${path}`;
      await db('mh_tests', `owner_id=eq.${encodeURIComponent(user.id)}&group_name=eq.${encodeURIComponent(groupName)}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ group_avatar_url: publicUrl, updated_at: new Date().toISOString() }) });
      await upsertGroupConfig(user.id, groupName, { group_avatar_url: publicUrl });
      return reply({ ok: true, group_name: groupName, group_avatar_url: publicUrl });
    }
    if (action === 'upload_gif' || action === 'upload_library_gif') {
      const libraryOnly = action === 'upload_library_gif';
      const testId = String(body.test_id || '');
      let testTitle = String(body.label || '').slice(0, 160);
      if (!libraryOnly) { await ensureTeacherOwnsTest(testId, user.id); const rows = await db('mh_tests', `id=eq.${encodeURIComponent(testId)}&owner_id=eq.${encodeURIComponent(user.id)}&select=title&limit=1`); testTitle = String(rows?.[0]?.title || testTitle); }
      const dataUrl = String(body.data_url || '');
      const match = dataUrl.match(/^data:image\/gif;base64,([A-Za-z0-9+/=]+)$/);
      if (!match) throw new Error('Choose an animated GIF file.');
      const binary = atob(match[1]);
      if (binary.length > 5 * 1024 * 1024) throw new Error('GIF size limit is 5 MB.');
      const bytes = Uint8Array.from(binary, c => c.charCodeAt(0));
      const folder = libraryOnly ? 'library' : testId;
      const path = `${user.id}/${folder}/${crypto.randomUUID()}.gif`;
      const upload = await fetch(`${SB_URL}/storage/v1/object/mh-gifs/${path}`, { method: 'POST', headers: adminHeaders({ 'Content-Type': 'image/gif', 'x-upsert': 'true' }), body: bytes });
      if (!upload.ok) throw new Error('GIF upload failed.');
      const publicUrl = `${SB_URL}/storage/v1/object/public/mh-gifs/${path}`;
      await db('mh_gif_library', 'on_conflict=owner_id,gif_url', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify({ owner_id: user.id, gif_url: publicUrl, label: testTitle || 'Feltöltött GIF' }) });
      if (!libraryOnly) await db('mh_tests', `id=eq.${encodeURIComponent(testId)}&owner_id=eq.${encodeURIComponent(user.id)}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ monster_gif_url: publicUrl, updated_at: new Date().toISOString() }) });
      return reply({ ok: true, gif_url: publicUrl });
    }
    if (action === 'assign_test_group') {
      const testId = String(body.test_id || '');
      await ensureTeacherOwnsTest(testId, user.id);
      const groupName = String(body.group_name || '').trim();
      if (!groupName || groupName.length > 120) throw new Error('Válassz érvényes csoportot.');
      const groupAvatarUrl = String(body.group_avatar_url || '').trim();
      if (groupAvatarUrl && !groupAvatarUrl.startsWith(`${SB_URL}/storage/v1/object/public/mh-group-avatars/${user.id}/groups/`)) throw new Error('Choose a group avatar uploaded by this teacher account.');
      if (bannerUrl && !bannerUrl.startsWith(`${SB_URL}/storage/v1/object/public/mh-group-avatars/${user.id}/banners/`)) throw new Error('Choose a banner uploaded by this teacher account.');
      const roster = Array.isArray(body.student_roster) ? body.student_roster.slice(0, 100).map((student: Json) => ({
        name: String(student.name || '').trim().slice(0, 120),
        nickname: String(student.nickname || '').trim().slice(0, 80),
      })).filter((student: Json) => student.name) : [];
      await db('mh_tests', `id=eq.${encodeURIComponent(testId)}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ group_name: groupName, group_avatar_url: groupAvatarUrl || null, student_roster: roster, updated_at: new Date().toISOString() }) });
      return reply({ ok: true, group_name: groupName });
    }
    if (action === 'close_test') {
      const testId = String(body.test_id || '');
      await ensureTeacherOwnsTest(testId, user.id);
      await db('mh_tests', `id=eq.${encodeURIComponent(testId)}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ status: 'closed', updated_at: new Date().toISOString() }) });
      return reply({ ok: true });
    }
    if (action === 'reopen_test') {
      const testId = String(body.test_id || '');
      await ensureTeacherOwnsTest(testId, user.id);
      await db('mh_tests', `id=eq.${encodeURIComponent(testId)}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ status: 'published', updated_at: new Date().toISOString() }) });
      return reply({ ok: true });
    }
    if (action === 'review_submission') {
      const submissionId = String(body.submission_id || '');
      const rows = await db('mh_submissions', `id=eq.${encodeURIComponent(submissionId)}&select=*&limit=1`);
      if (!rows?.length) throw new Error('Submission not found.');
      const submission = rows[0];
      await ensureTeacherOwnsTest(String(submission.test_id), user.id);
      const items = await db('mh_test_items', `test_id=eq.${encodeURIComponent(submission.test_id)}&select=id,position,max_points&order=position.asc`);
      const requested = Array.isArray(body.scores) ? body.scores : [];
      if (requested.length !== items.length) throw new Error('Score list does not match the test.');
      const manual: Record<string, number> = {};
      const finalScores = items.map((item: Json, i: number) => {
        const value = requested[i];
        if (value === null || value === undefined || value === '') return Number(submission.automatic_scores[i] || 0);
        const score = Number(value), max = Number(item.max_points || 1);
        if (!Number.isFinite(score) || score < 0 || score > max || Math.abs(score * 2 - Math.round(score * 2)) > 1e-8) throw new Error('Manual score must be 0, 0.5, or another half-point value up to the item maximum.');
        manual[String(i)] = score;
        return score;
      });
      const extraPoints = body.extra_points === undefined ? Number(submission.manual_scores?.extra || 0) : Number(body.extra_points || 0);
      if (!Number.isFinite(extraPoints) || extraPoints < 0 || Math.abs(extraPoints * 2 - Math.round(extraPoints * 2)) > 1e-8) throw new Error('Extra points must be zero or a positive half-point value.');
      if (extraPoints > 0) manual.extra = extraPoints;
      const total = finalScores.reduce((sum: number, score: number) => sum + score, 0) + extraPoints;
      await db('mh_submission_revisions', '', { method: 'POST', body: JSON.stringify({ submission_id: submission.id, actor: 'teacher', old_answers: submission.answers, old_manual_scores: submission.manual_scores, old_final_total: submission.final_total }) });
      await db('mh_submissions', `id=eq.${encodeURIComponent(submissionId)}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ manual_scores: manual, final_total: total, updated_at: new Date().toISOString() }) });
      return reply({ ok: true, final_total: total, max_total: Number(submission.max_total) });
    }
    throw new Error('Unknown action.');
  } catch (error) {
    const message = String((error as Error).message || error);
    const status = /sign in|session|authorized|teacher account|edit link|unavailable|closed/i.test(message) ? 403 : 400;
    return fail(message, status);
  }
});

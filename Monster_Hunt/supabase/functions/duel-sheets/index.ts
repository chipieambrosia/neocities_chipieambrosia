const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'apikey, authorization, content-type',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Content-Type': 'application/json; charset=utf-8',
};

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('', { headers: CORS });
  try {
    const url = new URL(req.url);
    const id = url.searchParams.get('spreadsheet_id');
    const gid = url.searchParams.get('gid');
    if (!id || !/^[\w-]{20,100}$/.test(id)) throw new Error('Invalid sheet id.');
    const base = `https://docs.google.com/spreadsheets/d/${id}`;

    if (gid !== null) {
      if (!/^\d+$/.test(gid)) throw new Error('Invalid sheet tab id.');
      const response = await fetch(`${base}/export?format=csv&gid=${gid}`, { headers: { 'User-Agent': 'Mozilla/5.0' } });
      if (!response.ok) throw new Error(`The sheet cannot be read anonymously (${response.status}). Set Google Sheets sharing to “Anyone with the link — Viewer”.`);
      const csv = await response.text();
      if (/^\s*<!doctype html|^\s*<html/i.test(csv)) throw new Error('Google Sheets returned a page instead of CSV. Set sharing to “Anyone with the link — Viewer”.');
      return Response.json({ csv }, { headers: CORS });
    }

    const response = await fetch(`${base}/edit`, { headers: { 'User-Agent': 'Mozilla/5.0' } });
    if (!response.ok) throw new Error(`The sheet cannot be read anonymously (${response.status}). Set Google Sheets sharing to “Anyone with the link — Viewer”.`);
    const html = await response.text();
    if (/You need access|Request access|Sign in to continue/i.test(html)) {
      throw new Error('Google Sheets is not publicly readable. Set sharing to “Anyone with the link — Viewer”.');
    }

    const found = new Map<string, string>();
    // Google Sheets embeds tab metadata in its serialized page bootstrap as [index, 0, "gid", [{"1":[[0,0,"title"], ...]].
    for (const match of html.matchAll(/\[(\d+),\s*0,\s*\\?"(\d+)"\s*,\s*\[\s*\{\s*\\?"1"\\?\s*:\s*\[\s*\[\d+,\s*\d+,\s*\\?"([^"\\]+)"/g)) {
      found.set(match[2], match[3]);
    }
    // Keep support for older Google Sheets bootstrap formats.
    for (const match of html.matchAll(/\[\s*\d+\s*,\s*["']([^"'<>]{1,120})["']\s*,\s*\d+\s*,\s*\d+\s*,\s*\d+\s*,\s*\d+\s*,\s*(\d+)/g)) {
      found.set(match[2], match[1]);
    }
    for (const match of html.matchAll(/"sheetId"\s*:\s*(\d+)[\s\S]{0,800}?"title"\s*:\s*"([^"\\]+)"/g)) {
      found.set(match[1], match[2]);
    }
    for (const match of html.matchAll(/"title"\s*:\s*"([^"\\]+)"[\s\S]{0,800}?"sheetId"\s*:\s*(\d+)/g)) {
      found.set(match[2], match[1]);
    }
    if (!found.size) throw new Error('Google Sheets did not return tab information. Confirm that “Anyone with the link” has Viewer access, then try again.');
    return Response.json({ sheets: [...found].map(([sheetId, title]) => ({ sheetId: Number(sheetId), title })) }, { headers: CORS });
  } catch (error) {
    const message = String((error as Error).message || error);
    return Response.json({ error: message }, { status: 400, headers: CORS });
  }
});

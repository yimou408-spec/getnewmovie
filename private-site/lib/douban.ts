/** Safe, dependency-free readers for the owner's exported or public Douban records. */
export type ImportedMovie = {
  externalId?: string;
  title: string;
  originalTitle?: string;
  year?: number;
  status: 'seen' | 'wish' | 'watching';
  rating: number | null;
  comment?: string;
  date?: string;
  source: 'douban-import' | 'douban-public';
};

type Status = ImportedMovie['status'];
type Row = Record<string, unknown>;
type ImportResult = { records: ImportedMovie[]; warnings: string[] };
const MAX_INPUT = 8 * 1024 * 1024;
const MAX_RECORDS = 20_000;
const own = (o: object, key: string) => Object.prototype.hasOwnProperty.call(o, key);
const scalar = (v: unknown): string => typeof v === 'string' ? v : typeof v === 'number' && Number.isFinite(v) ? String(v) : '';

function checkedInput(input: string): string {
  if (typeof input !== 'string' || !input.trim()) throw new Error('导入内容为空。');
  if (input.length > MAX_INPUT) throw new Error('文件超过 8 MB，请分批导入。');
  if (/\u0000/.test(input)) throw new Error('文件含不支持的控制字符，请使用 UTF-8 文本文件。');
  return input.replace(/^\uFEFF/, '').trim();
}

function decodeEntities(value: string): string {
  const named: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
  return value.replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (whole, name: string) => {
    if (name[0] !== '#') return named[name.toLowerCase()] ?? whole;
    const n = name[1].toLowerCase() === 'x' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
    return n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : '\uFFFD';
  });
}

function withoutActiveMarkup(input: string): string {
  return input.replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style|iframe|object)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '');
}

function textOf(input: string, keepLines = false): string {
  let value = withoutActiveMarkup(input).replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
  value = value.replace(/<br\b[^>]*\/?\s*>|<\/(?:p|div|li|tr|h[1-6])\s*>/gi, '\n').replace(/<[^>]*>/g, '');
  value = decodeEntities(value).replace(/\r\n?/g, '\n');
  return keepLines ? value.split('\n').map(s => s.replace(/[\t ]+/g, ' ').trim()).filter(Boolean).join('\n').trim() : value.replace(/\s+/g, ' ').trim();
}

function attr(attributes: string, name: string): string {
  const match = attributes.match(new RegExp('(?:^|\\s)' + name + '\\s*=\\s*(?:"([^"]*)"|\'([^\']*)\'|([^\\s>]+))', 'i'));
  return decodeEntities(match ? match[1] ?? match[2] ?? match[3] ?? '' : '');
}

function classContent(html: string, wanted: string): string | null {
  const re = /<([a-z][a-z\d]*)\b([^>]*)>([\s\S]*?)<\/\1\s*>/gi;
  // Match opening tags separately so a containing div cannot hide its inner span.
  const opens = /<([a-z][a-z\d]*)\b([^>]*)>/gi;
  for (let match; (match = opens.exec(html));) {
    if (!attr(match[2], 'class').split(/\s+/).includes(wanted)) continue;
    re.lastIndex = match.index;
    const section = re.exec(html);
    if (section?.index === match.index) return section[3];
  }
  return null;
}

function subjectId(value: unknown): string | undefined {
  try {
    const url = new URL(scalar(value));
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.port || url.hostname !== 'movie.douban.com') return undefined;
    return url.pathname.match(/^\/subject\/(\d{1,20})\/?$/)?.[1];
  } catch { return undefined; }
}

/** Only actual Douban profile URLs are accepted; no fetch ever follows an input URL. */
export function extractDoubanUser(input: string): string | null {
  if (typeof input !== 'string') return null;
  const value = input.trim();
  if (value.length > 2048 || /[\u0000-\u0020\\]/.test(value)) return null;
  const validId = (s: string) => /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(s) && s !== '.' && s !== '..';
  if (validId(value)) return value;
  // Reject normalized traversal rather than letting URL() remove it first.
  if (/(?:\/|%2f)(?:\.{1,2}|%2e(?:%2e)?)(?:\/|%2f|$)/i.test(value)) return null;
  try {
    const url = new URL(value);
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.port) return null;
    if (!['douban.com', 'www.douban.com', 'movie.douban.com', 'm.douban.com'].includes(url.hostname)) return null;
    const id = url.pathname.match(/^\/people\/([^/]+)(?:\/(?:collect|wish|do))?\/?$/)?.[1];
    return id && validId(id) ? id : null;
  } catch { return null; }
}

function statusOf(value: unknown): Status | undefined {
  const v = scalar(value).trim().toLowerCase();
  if (['seen', 'watched', 'collect', '看过', '已看', '已观看'].includes(v)) return 'seen';
  if (['wish', 'wishlist', 'want to watch', '想看'].includes(v)) return 'wish';
  if (['watching', 'do', 'doing', '在看', '正在看', '最近在看'].includes(v)) return 'watching';
  return undefined;
}

function yearOf(value: unknown): number | undefined {
  const match = scalar(value).match(/(?:^|\D)((?:18|19|20|21)\d{2})(?:\D|$)/);
  const n = match ? Number(match[1]) : NaN;
  return n >= 1880 && n <= 2199 ? n : undefined;
}

function dateOf(value: unknown): string | undefined {
  const s = scalar(value).trim();
  if (!s) return undefined;
  const plain = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:$|\s)/);
  if (plain) {
    const year = Number(plain[1]), month = Number(plain[2]), day = Number(plain[3]);
    const d = new Date(Date.UTC(year, month - 1, day));
    return d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day ? `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}` : undefined;
  }
  const timestamp = Date.parse(s);
  return Number.isFinite(timestamp) ? new Date(timestamp + 8 * 3600_000).toISOString().slice(0, 10) : undefined;
}

function starRating(value: unknown): number | null {
  if (value === null || value === undefined || scalar(value).trim() === '') return null;
  const s = scalar(value).trim();
  const words: Record<string, number> = { '很差': 1, '较差': 2, '还行': 3, '推荐': 4, '力荐': 5 };
  if (own(words, s)) return words[s];
  if (/^[★⭐]{1,5}[☆✩]*$/u.test(s)) return [...s].filter(x => x === '★' || x === '⭐').length;
  const n = Number(s.replace(/(?:星|星级)$/, '').trim());
  return Number.isInteger(n) && n >= 1 && n <= 5 ? n : null;
}

function tenPointPersonal(value: unknown): number | null {
  if (value === null || value === undefined || scalar(value).trim() === '') return null;
  const n = Number(scalar(value));
  return [2, 4, 6, 8, 10].includes(n) ? n / 2 : null;
}

function splitTitle(raw: string): { title: string; originalTitle?: string; year?: number } {
  let title = textOf(raw).replace(/^\[[^\]]+\]\s*/, '').trim();
  let year: number | undefined;
  const match = title.match(/\s*[（(]((?:18|19|20|21)\d{2})[）)]\s*$/);
  if (match) { year = yearOf(match[1]); title = title.slice(0, match.index).trim(); }
  const parts = title.split(/\s+\/\s+/);
  return { title: parts[0].trim(), ...(parts.length > 1 ? { originalTitle: parts.slice(1).join(' / ') } : {}), ...(year ? { year } : {}) };
}

function keyOf(value: string): string { return value.replace(/^\uFEFF/, '').toLowerCase().replace(/[\s_\-()（）/:：]/g, ''); }
function normalizedRow(row: Row): Row { return Object.fromEntries(Object.entries(row).map(([key, value]) => [keyOf(key), value])); }
function pick(row: Row, ...keys: string[]): unknown {
  for (const key of keys) if (own(row, keyOf(key))) return row[keyOf(key)];
  return undefined;
}
function has(row: Row, ...keys: string[]): boolean { return keys.some(key => own(row, keyOf(key))); }

function recordFromRow(raw: Row, defaultStatus: Status, warnings: string[]): ImportedMovie | null {
  const row = normalizedRow(raw);
  const category = scalar(pick(row, 'category', 'categoryName', 'mediaType', '类别', '品类')).toLowerCase();
  const url = scalar(pick(row, 'url', 'link', 'doubanUrl', '豆瓣链接', '条目链接'));
  if (/^(book|music|game|tv|series|读书|图书|书籍|音乐|游戏|电视剧)$/.test(category) || /^https?:\/\/(?:book|music)\.douban\.com\//i.test(url)) {
    warnings.push('已跳过明确标记为图书、音乐、游戏或剧集的记录。'); return null;
  }
  const titleValue = pick(row, 'title', 'name', '片名', '电影名', '电影名称', '中文片名', '标题', '名称');
  if (!scalar(titleValue).trim()) { warnings.push('部分记录没有片名，已跳过。'); return null; }
  const titleParts = splitTitle(scalar(titleValue));
  if (!titleParts.title) { warnings.push('部分记录没有可识别片名，已跳过。'); return null; }
  const rawStatus = pick(row, 'status', 'statusName', '状态', '观看状态', '收藏状态');
  const status = statusOf(rawStatus) ?? (scalar(rawStatus).trim() ? undefined : defaultStatus);
  if (!status) { warnings.push('部分记录的观看状态无法识别，已跳过；请使用“看过、想看、在看”。'); return null; }
  if (!scalar(rawStatus).trim()) warnings.push(`没有观看状态的记录按“${defaultStatus === 'wish' ? '想看' : defaultStatus === 'watching' ? '在看' : '看过'}”导入。`);

  let rating: number | null = null;
  // Nade exports BOTH stars (1–5) and rating (2–10). An empty stars field stays null.
  if (has(row, 'stars', '星级', 'personalStars', '个人星级')) {
    rating = starRating(pick(row, 'stars', '星级', 'personalStars', '个人星级'));
  } else if (has(row, 'personalRating', 'userRating', 'myRating', '个人评分', '我的评分', '我的评分5分', '个人评分5分', 'rating5')) {
    rating = starRating(pick(row, 'personalRating', 'userRating', 'myRating', '个人评分', '我的评分', '我的评分5分', '个人评分5分', 'rating5'));
  } else if (has(row, '我的评分10分', '个人评分10分', 'myRating10', 'personalRating10', 'Rating10')) {
    rating = tenPointPersonal(pick(row, '我的评分10分', '个人评分10分', 'myRating10', 'personalRating10', 'Rating10'));
  } else {
    // Generic rating is accepted only within an explicit personal collection record.
    // A public metadata row with just title/rating has no evidence of personal stars.
    // A Nade row missing its stars field still has an explicitly identifiable 10-point schema.
    const isNade = has(row, 'subjectId') && has(row, 'markedAt') && has(row, 'statusName') && has(row, 'exportedAt');
    const value = pick(row, 'rating', '评分');
    const hasPersonalContext = statusOf(rawStatus) !== undefined || has(row, 'markedAt', 'markedDate', 'watchedDate', '打分日期', '标记日期', '观看日期');
    rating = isNade ? tenPointPersonal(value) : hasPersonalContext ? starRating(value) : null;
    if (value !== undefined && value !== null && scalar(value).trim() && rating === null) warnings.push('部分评分不是明确的个人 1–5 星，已保留为未评分；公众分数不会参与学习。');
  }
  const rawId = scalar(pick(row, 'externalId', 'subjectId', 'doubanId', '豆瓣条目ID', '豆瓣ID'));
  const idFromUrl = subjectId(url);
  const externalId = /^\d{1,20}$/.test(rawId) ? rawId : idFromUrl;
  if (externalId && idFromUrl && externalId !== idFromUrl) { warnings.push('部分记录的豆瓣 ID 与条目链接冲突，已跳过。'); return null; }
  const originalTitle = textOf(scalar(pick(row, 'originalTitle', 'original_title', '原名', '原名别名', '别名'))) || titleParts.originalTitle;
  const year = yearOf(pick(row, 'year', 'releaseYear', '年份', '上映年份', '上映日期')) ?? titleParts.year ?? yearOf(pick(row, 'info', '影片信息'));
  const comment = textOf(scalar(pick(row, 'comment', 'review', '我的短评', '短评', '评论', '备注')), true);
  const date = dateOf(pick(row, 'markedAt', 'markedDate', 'date', 'watchedDate', '打分日期', '标记日期', '观看日期', '日期'));
  return { title: titleParts.title, status, rating, source: 'douban-import', ...(externalId ? { externalId } : {}), ...(originalTitle ? { originalTitle } : {}), ...(year ? { year } : {}), ...(comment ? { comment } : {}), ...(date ? { date } : {}) };
}

/** RFC 4180-style quoted fields, including embedded CRLF, quotes and delimiters. */
function csvRows(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], field = '', quoted = false, closedQuote = false;
  const finishField = () => { row.push(field); field = ''; closedQuote = false; };
  const finishRow = () => { finishField(); if (row.some(v => v.trim())) rows.push(row); row = []; if (rows.length > MAX_RECORDS + 1) throw new Error('记录超过 20000 条，请分批导入。'); };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else { quoted = false; closedQuote = true; } }
      else field += c;
      continue;
    }
    if (c === delimiter) { finishField(); continue; }
    if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; finishRow(); continue; }
    if (closedQuote) { if (c === ' ' || c === '\t') continue; throw new Error('CSV 引号结束后出现多余字符，请检查文件。'); }
    if (c === '"') { if (field.trim()) throw new Error('CSV 字段中的引号未正确转义。'); field = ''; quoted = true; }
    else field += c;
  }
  if (quoted) throw new Error('CSV 引号没有闭合，请检查文件。');
  if (row.length || field || closedQuote) finishRow();
  return rows;
}

function blockedReason(html: string): string | null {
  if (/安全验证|请输入验证码|异常请求|访问过于频繁|检测到有异常|人机验证|captcha(?:\.com|["'=\s])/i.test(html)) return '豆瓣返回安全验证或访问限制页面，请在自己的浏览器完成验证后再导入，或上传已有导出文件。';
  if (/<input\b[^>]*type\s*=\s*["']?password/i.test(html) || /<title[^>]*>\s*(?:登录豆瓣|豆瓣登录|Sign in)/i.test(html)) return '豆瓣返回登录页面；当前没有读取到片单，请上传本人已导出的文件。';
  return null;
}

export function parseDoubanFeed(input: string): ImportedMovie[] {
  const xml = checkedInput(input);
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new Error('RSS 不支持 DOCTYPE 或自定义实体格式。');
  if (!/<rss\b/i.test(xml) || !/<channel\b/i.test(xml)) throw new Error(blockedReason(xml) ?? '未识别到有效豆瓣 RSS 格式。');
  const records: ImportedMovie[] = [];
  const getTag = (block: string, tag: string) => block.match(new RegExp('<' + tag + '\\b[^>]*>([\\s\\S]*?)<\\/' + tag + '\\s*>', 'i'))?.[1] ?? '';
  for (const item of xml.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item\s*>/gi)) {
    const block = item[1];
    const rawTitle = textOf(getTag(block, 'title'));
    const prefix = rawTitle.match(/^(看过|想看|最近在看|在看)\s*/);
    const externalId = subjectId(textOf(getTag(block, 'link')));
    if (!prefix || !externalId) continue;
    const parts = splitTitle(rawTitle.slice(prefix[0].length));
    if (!parts.title) continue;
    const description = textOf(getTag(block, 'description'), true);
    const ratingWord = description.match(/(?:^|\n|\|)\s*推荐\s*[:：]\s*(力荐|推荐|还行|较差|很差)(?:\s|$)/)?.[1];
    const comment = description.match(/(?:^|\n|\|)\s*(?:短评|备注)\s*[:：]\s*([\s\S]*)/)?.[1]?.trim();
    const date = dateOf(textOf(getTag(block, 'pubDate')));
    records.push({ ...parts, externalId, status: statusOf(prefix[1])!, rating: starRating(ratingWord), source: 'douban-public', ...(comment ? { comment } : {}), ...(date ? { date } : {}) });
    if (records.length > MAX_RECORDS) throw new Error('RSS 记录过多，请分批处理。');
  }
  return records;
}

export function parseDoubanCollection(input: string, status: Status): ImportedMovie[] {
  if (!['seen', 'wish', 'watching'].includes(status)) throw new Error('观看状态无效。');
  const original = checkedInput(input);
  const html = withoutActiveMarkup(original);
  const starts: number[] = [];
  for (const open of html.matchAll(/<(?:div|li|article)\b([^>]*)>/gi)) {
    if (attr(open[1], 'class').split(/\s+/).includes('item')) starts.push(open.index!);
  }
  const records: ImportedMovie[] = [];
  for (let index = 0; index < starts.length; index++) {
    const block = html.slice(starts[index], starts[index + 1] ?? html.length);
    const titleArea = classContent(block, 'title') ?? block;
    let externalId: string | undefined, title = '';
    for (const anchor of titleArea.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi)) {
      const id = subjectId(attr(anchor[1], 'href'));
      if (!id) continue;
      const candidate = textOf(anchor[2]) || attr(anchor[1], 'title');
      if (candidate) { externalId = id; title = candidate; break; }
    }
    if (!externalId || !title) continue;
    const parts = splitTitle(title);
    if (!parts.title) continue;
    let rating: number | null = null;
    for (const opening of block.matchAll(/<[a-z][a-z\d]*\b([^>]*)>/gi)) {
      const star = attr(opening[1], 'class').match(/(?:^|\s)rating([1-5])-t(?:\s|$)/);
      if (star) { rating = Number(star[1]); break; }
    }
    const date = dateOf(textOf(classContent(block, 'date') ?? ''));
    const year = parts.year ?? yearOf(textOf(classContent(block, 'intro') ?? ''));
    const comment = textOf(classContent(block, 'comment') ?? '', true);
    records.push({ ...parts, externalId, status, rating, source: 'douban-public', ...(year ? { year } : {}), ...(date ? { date } : {}), ...(comment ? { comment } : {}) });
    if (records.length > MAX_RECORDS) throw new Error('片单记录过多，请分批导入。');
  }
  if (!records.length) {
    const blocked = blockedReason(original);
    if (blocked) throw new Error(blocked);
    const explicitlyEmpty = /(?:\(0\)|（0）|0\s*部|还没有(?:看|想看|在看)|暂无(?:电影|记录))/i.test(textOf(html));
    if (explicitlyEmpty && /grid-view|看过的电影|想看的电影|在看的电影/i.test(html)) return [];
    throw new Error('没有识别到豆瓣片单记录，页面格式可能已变化；请导入 CSV、JSON 或每行一个片名的文本。');
  }
  return records;
}

function jsonRecords(value: unknown, depth = 0): unknown[] | null {
  if (Array.isArray(value)) return value;
  if (!value || typeof value !== 'object' || depth > 3) return null;
  const object = value as Row;
  for (const key of ['records', 'movies', 'items', 'collection', 'collections', 'data']) {
    if (!own(object, key)) continue;
    const result = jsonRecords(object[key], depth + 1);
    if (result) return result;
  }
  return null;
}

function inferredStatus(filename: string): Status {
  return /wish|watchlist|想看/i.test(filename) ? 'wish' : /watching|在看/i.test(filename) ? 'watching' : 'seen';
}

export function parseImport(input: string, filename = ''): ImportResult {
  const text = checkedInput(input);
  const warnings: string[] = [];
  let records: ImportedMovie[] = [];
  const defaultStatus = inferredStatus(filename);
  if (/^\s*(?:<\?xml[^>]*>\s*)?<rss\b/i.test(text) || /\.rss$|\.xml$/i.test(filename)) {
    records = parseDoubanFeed(text).map(record => ({ ...record, source: 'douban-import' }));
    warnings.push('RSS 只包含近期标记，不能代表全部观影历史；书籍和音乐记录已排除。');
  } else if (/^[\[{]/.test(text) || /\.json$/i.test(filename)) {
    let value: unknown;
    try { value = JSON.parse(text); } catch { throw new Error('JSON 格式无效，请上传未损坏的导出文件。'); }
    const rows = jsonRecords(value);
    if (!rows) throw new Error('JSON 中没有可识别的 records、movies 或 items 记录数组。');
    if (rows.length > MAX_RECORDS) throw new Error('记录超过 20000 条，请分批导入。');
    records = rows.flatMap(value => {
      if (!value || typeof value !== 'object' || Array.isArray(value)) { warnings.push('部分记录不是有效对象，已跳过。'); return []; }
      const record = recordFromRow(value as Row, defaultStatus, warnings);
      return record ? [record] : [];
    });
    if (rows.length && !records.length) throw new Error('文件中没有可用的电影记录：请检查片名、类型和观看状态。');
  } else if (/^<(?:!doctype|html|head|body|div|section|\?xml)/i.test(text) || /\.html?$/i.test(filename)) {
    let status = defaultStatus;
    const h1 = text.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i)?.[1] ?? '';
    if (/想看/.test(textOf(h1))) status = 'wish';
    else if (/在看/.test(textOf(h1))) status = 'watching';
    records = parseDoubanCollection(text, status).map(record => ({ ...record, source: 'douban-import' }));
    warnings.push('HTML 仅导入文件实际包含的片单条目；分页之外的记录不会自动补齐。');
  } else {
    const firstLine = text.split(/\r?\n/, 1)[0];
    const delimiter = firstLine.includes('\t') ? '\t' : firstLine.includes(',') ? ',' : firstLine.includes(';') ? ';' : ',';
    const csvLike = /\.(csv|tsv)$/i.test(filename) || (/[\t,;]/.test(firstLine) && /(?:^|[\t,;"\s])(?:title|name|片名|标题|中文片名|电影名称)(?:$|[\t,;"\s])/i.test(firstLine));
    if (csvLike) {
      const rows = csvRows(text, delimiter);
      const header = rows.shift() ?? [];
      if (!header.some(key => ['title', 'name', '片名', '电影名', '电影名称', '中文片名', '标题', '名称'].includes(keyOf(key)))) throw new Error('CSV 缺少片名列，请使用 title、片名或标题作为列名。');
      if (new Set(header.map(keyOf)).size !== header.length) throw new Error('CSV 有重复列名，请检查后重新导入。');
      for (const values of rows) {
        if (values.length !== header.length) { warnings.push('部分 CSV 行列数不一致，已跳过，避免把评分或短评错列。'); continue; }
        const row = Object.fromEntries(header.map((key, i) => [key, values[i]]));
        const record = recordFromRow(row, defaultStatus, warnings);
        if (record) records.push(record);
      }
      if (rows.length && !records.length) throw new Error('CSV 中没有可用电影记录，请检查片名和列数。');
    } else {
      let groupStatus = defaultStatus;
      for (const sourceLine of text.split(/\r?\n/)) {
        let line = sourceLine.trim().replace(/^(?:[-*•]\s+|\d+[.、)]\s*)/, '');
        if (!line) continue;
        const headingStatus = statusOf(line.replace(/[:：]\s*$/, ''));
        if (headingStatus) { groupStatus = headingStatus; continue; }
        const prefix = line.match(/^(看过|已看|想看|在看|正在看)\s*[:：]\s*/);
        const status = prefix ? statusOf(prefix[1])! : groupStatus;
        if (prefix) line = line.slice(prefix[0].length);
        const stars = line.match(/[★⭐☆✩]+\s*$/u);
        const rating = stars ? starRating(stars[0]) : null;
        if (stars && rating !== null) line = line.slice(0, stars.index).trim();
        const url = line.match(/https?:\/\/movie\.douban\.com\/subject\/\d+\/?(?:\?[^\s]*)?/i)?.[0];
        const externalId = subjectId(url);
        if (url) line = line.replace(url, '').trim();
        const parts = splitTitle(line);
        if (!parts.title) { warnings.push('只有链接而没有片名的行已跳过。'); continue; }
        records.push({ ...parts, ...(externalId ? { externalId } : {}), status, rating, source: 'douban-import' });
        if (records.length > MAX_RECORDS) throw new Error('记录超过 20000 条，请分批导入。');
      }
      warnings.push('纯文本按每行一部电影处理；没有状态的条目默认为看过，没有星级的条目保持未评分。');
    }
  }
  return { records, warnings: [...new Set(warnings)] };
}

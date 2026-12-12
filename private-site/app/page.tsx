'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Film, ShieldCheck, Heart, X, SkipForward, Undo2, Star, Bookmark, SlidersHorizontal, Database, Search, Upload, Download, Link2, RefreshCw, ChevronDown, ChevronRight, Plus, CheckCheck, Info, Sparkles, Cloud, CloudOff, LoaderCircle, ExternalLink, Compass, Check, Trash2 } from 'lucide-react';
import { rankMovies, explainProfile, type Movie, type Feedback } from '../lib/recommender';
import { parseImport, type ImportedMovie } from '../lib/douban';
import { effectiveFeedback, mergeImported, normalizedTitle, type MovieState, type ImportRecord } from '../lib/state';
import rawCatalogue from '../lib/catalogue.json';

type FilmEntry = Movie & { runtimeStatus?: string; backdropUrl?: string | null };
type ProfileResponse = { state: MovieState; revision: number; updatedAt: string | null; error?: string };
type DiscoverResponse = { movies: FilmEntry[]; message: string; error?: string };
type ImportPreview = { records: ImportedMovie[]; warnings: string[] };
type DoubanResult = { status: string; message: string; records: ImportedMovie[]; hasMore?: boolean; nextStart?: number; retrievedAt?: string; mode?: string };
const baseCatalogue = rawCatalogue as FilmEntry[];
const blank: MovieState = { feedback: [], imports: [], catalogueExtensions: [], context: { mood: 'any', maxMinutes: null, query: '' }, seedTags: [], douban: { userId: '', state: 'not-connected' } };
const moods = [['any', '随你推荐'], ['轻松', '轻松一点'], ['烧脑', '想动脑'], ['温暖', '暖一点'], ['紧张', '来点刺激'], ['浪漫', '浪漫一点']];
const tagLabels: Record<string, string> = { poker: '扑克', mindgames: '智斗', crime: '犯罪', heist: '盗窃计划', history: '历史', politics: '政治', war: '战争', scifi: '科幻', mystery: '悬疑', adventure: '冒险', nature: '自然', comedy: '喜剧', romance: '爱情', animation: '动画', family: '家庭', drama: '剧情', sport: '运动', music: '音乐', thriller: '惊悚', fantasy: '奇幻' };
const tabs = [{ id: 'feed', label: '为你', icon: Film }, { id: 'list', label: '我的片单', icon: Bookmark }, { id: 'douban', label: '豆瓣', icon: Database }, { id: 'taste', label: '口味', icon: SlidersHorizontal }];
function safeUrl(value?: string | null) { try { const u = new URL(value ?? ''); return u.protocol === 'https:' && !u.username && !u.password ? u.href : undefined; } catch { return undefined; } }
function runtimeText(m: FilmEntry) { return m.runtime ? `${m.runtimeStatus === 'reference' ? '约 ' : ''}${m.runtime} 分钟` : '片长待核'; }
function filmLink(m: Movie) { return m.doubanId ? `https://movie.douban.com/subject/${m.doubanId}/` : `https://search.douban.com/movie/subject_search?search_text=${encodeURIComponent(m.title + ' ' + m.year)}`; }

export default function Home() {
    const [tab, setTab] = useState('feed');
    const [state, setState] = useState<MovieState>(blank);
    const [ready, setReady] = useState(false), [saving, setSaving] = useState(false), [connected, setConnected] = useState(false), [login, setLogin] = useState(false);
    const [message, setMessage] = useState(''), [toast, setToast] = useState(''), [lastSaved, setLastSaved] = useState<string | null>(null);
    const revision = useRef(0), stateRef = useRef(state), saveLock = useRef(false);
    const [extras, setExtras] = useState<FilmEntry[]>([]), [skipped, setSkipped] = useState<string[]>([]), [undo, setUndo] = useState<MovieState | null>(null);
    const [ratingMovie, setRatingMovie] = useState<FilmEntry | null>(null), [rating, setRating] = useState<number | null>(null), [detail, setDetail] = useState<FilmEntry | null>(null);
    const [showReset, setShowReset] = useState(false), [search, setSearch] = useState(''), [listMode, setListMode] = useState('wish');
    const [doubanInput, setDoubanInput] = useState(''), [importText, setImportText] = useState(''), [importPreview, setImportPreview] = useState<ImportPreview | null>(null);
    const [importBusy, setImportBusy] = useState(false), [doubanResult, setDoubanResult] = useState<DoubanResult | null>(null), [discoverBusy, setDiscoverBusy] = useState(false);
    const [queryInput, setQueryInput] = useState(''), [matchRecord, setMatchRecord] = useState<ImportRecord | null>(null), [matchQuery, setMatchQuery] = useState('');
    const pointer = useRef<{ x: number; y: number } | null>(null);
    const discoverRequest = useRef(0);
    const catalogue = useMemo(() => {
        const names = new Set(baseCatalogue.flatMap(m => [m.title, m.originalTitle ?? ''].map(n => normalizedTitle(n) + ':' + m.year)));
        return [...baseCatalogue, ...extras.filter(m => !names.has(normalizedTitle(m.title) + ':' + m.year))];
    }, [extras]);
    const feedback = useMemo(() => effectiveFeedback(state), [state]);
    const ranked = useMemo(() => rankMovies(catalogue, { feedback, seedTags: state.seedTags, sessionSkipped: skipped }, state.context, catalogue.length), [catalogue, feedback, state.seedTags, state.context, skipped]);
    const current = ranked[0], movie = current?.movie as FilmEntry | undefined;
    const insight = useMemo(() => explainProfile(catalogue, { feedback, seedTags: state.seedTags }), [catalogue, feedback, state.seedTags]);
    const watched = feedback.filter(f => f.status === 'seen').length, wishes = feedback.filter(f => f.status === 'wish').length;
    const matched = state.imports.filter(r => r.matchedId).length, pending = state.imports.length - matched;
    const list = catalogue.filter(m => feedback.some(f => f.movieId === m.id && f.status === listMode)).filter(m => !search || [m.title, m.originalTitle ?? ''].join(' ').toLowerCase().includes(search.toLowerCase()));
    const busy = saving || !ready || !connected;
    const modalOpen = !!(ratingMovie || detail || importPreview || matchRecord || showReset);

    useEffect(() => { stateRef.current = state; }, [state]);
    useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(''), 4200); return () => clearTimeout(t); }, [toast]);
    useEffect(() => {
        if (!modalOpen) return;
        const old = document.body.style.overflow; document.body.style.overflow = 'hidden';
        const escape = (e: KeyboardEvent) => { if (e.key === 'Escape') { setRatingMovie(null); setDetail(null); setImportPreview(null); setMatchRecord(null); setShowReset(false); } };
        window.addEventListener('keydown', escape);
        return () => { document.body.style.overflow = old; window.removeEventListener('keydown', escape); };
    }, [modalOpen]);
    useEffect(() => {
        let active = true;
        fetch('/api/profile', { cache: 'no-store' }).then(async r => {
            const d = await r.json() as ProfileResponse;
            if (!r.ok) { if (r.status === 401 && active) setLogin(true); throw new Error(d.error ?? '私人记录暂时无法读取'); }
            if (active) { setState(d.state); setExtras((d.state.catalogueExtensions ?? []) as FilmEntry[]); stateRef.current = d.state; revision.current = d.revision; setDoubanInput(d.state.douban?.userId ?? ''); setQueryInput(d.state.context?.query ?? ''); setLastSaved(d.updatedAt); setConnected(true); }
        }).catch(e => { if (active) setMessage(e.message); }).finally(() => { if (active) setReady(true); });
        // Discard the old device-only cache. Server records are the only authority.
        try { localStorage.removeItem('tonight-catalogue-v1'); } catch { /* Storage may be unavailable. */ }
        return () => { active = false; };
    }, []);

    async function commit(next: MovieState, allowUndo = true) {
        if (saveLock.current || !connected) { setToast('请等待私人记录连接或保存完成。'); return false; }
        const previous = stateRef.current; saveLock.current = true; setSaving(true); setMessage('');
        try {
            const r = await fetch('/api/profile', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ state: next, revision: revision.current }) });
            const d = await r.json() as ProfileResponse;
            if (r.status === 409) { setState(d.state); setExtras((d.state.catalogueExtensions ?? []) as FilmEntry[]); stateRef.current = d.state; revision.current = d.revision; setLastSaved(d.updatedAt); setMessage(d.error ?? '另一台设备刚更新了记录，请重试这次操作。'); return false; }
            if (!r.ok) throw new Error(d.error ?? '尚未保存成功，请再试这次操作。');
            if (allowUndo) setUndo(previous);
            setState(next); setExtras((next.catalogueExtensions ?? []) as FilmEntry[]); stateRef.current = next; revision.current = d.revision; setLastSaved(d.updatedAt); return true;
        } catch (e) { setMessage(e instanceof Error ? e.message : '保存失败，反馈尚未记入。'); return false; }
        finally { saveLock.current = false; setSaving(false); }
    }
    async function react(m: Movie, status: Feedback['status'], stars: number | null = null) {
        const next = { ...stateRef.current, feedback: [...stateRef.current.feedback.filter(f => f.movieId !== m.id), { movieId: m.id, status, rating: stars, updatedAt: new Date().toISOString() }] };
        if (await commit(next)) { setSkipped(s => [...s, m.id]); setRatingMovie(null); setToast(status === 'wish' ? '已加入想看，继续发现下一部' : status === 'nope' ? '已记下没兴趣，后续方向已调整' : stars ? '评分已保存，推荐已更新' : '已记下看过；不根据未评分记录推断喜好'); return true; }
        return false;
    }
    function skip() { if (movie) { setSkipped(s => [...s, movie.id]); setToast('这轮先跳过，不改变长期口味'); } }
    async function changeContext(mood?: string, maxMinutes?: number | null) {
        const context = { ...stateRef.current.context, ...(mood !== undefined ? { mood } : {}), ...(maxMinutes !== undefined ? { maxMinutes } : {}) };
        if (await commit({ ...stateRef.current, context }, false)) setSkipped([]);
    }
    async function applyQuery(e: React.FormEvent) { e.preventDefault(); if (await commit({ ...stateRef.current, context: { ...stateRef.current.context, query: queryInput } }, false)) { setSkipped([]); setToast('已按可识别的题材关键词调整'); } }
    async function undoLast() { if (undo && await commit({ ...undo, catalogueExtensions: stateRef.current.catalogueExtensions }, false)) { setUndo(null); setSkipped([]); setToast('已撤销上次保存的操作'); } }
    async function loadMore(genre = 'all') {
        const requestToken = ++discoverRequest.current;
        setDiscoverBusy(true); setMessage('');
        try {
            const r = await fetch('/api/discover?genre=' + encodeURIComponent(genre));
            const d = await r.json() as DiscoverResponse;
            if (!r.ok) throw new Error(d.error ?? '实时片库暂时不可用');
            if (!Array.isArray(d.movies)) throw new Error('片库返回格式不正确，未修改已保存的目录。');
            if (requestToken !== discoverRequest.current) return; // A clear/reset invalidated this result.
            // Read the newest profile after the source fetch, preserving concurrent user changes.
            const latest = stateRef.current;
            const merged = Array.from(new Map([...(latest.catalogueExtensions ?? []), ...d.movies].map((m: FilmEntry) => [m.id, m])).values()) as FilmEntry[];
            if (await commit({ ...latest, catalogueExtensions: merged }, false)) {
                setToast(`已保存 ${d.movies.length} 部实时影片资料，其他设备可继续使用。`);
            }
        }
        catch (e) { if (requestToken === discoverRequest.current) setMessage(e instanceof Error ? e.message : '实时片库暂时不可用'); } finally { if (requestToken === discoverRequest.current) setDiscoverBusy(false); }
    }
    async function readFile(file: File) {
        if (file.size > 5000000) { setMessage('文件超过 5 MB，请拆分后导入。'); return; }
        try { setImportPreview(parseImport(await file.text(), file.name)); setMessage(''); } catch (e) { setMessage(e instanceof Error ? e.message : '未识别文件格式'); }
    }
    function previewText() { try { setImportPreview(parseImport(importText)); setMessage(''); } catch (e) { setMessage(e instanceof Error ? e.message : '未识别片单内容'); } }
    async function confirmImport() {
        if (!importPreview) return;
        const merged = mergeImported(stateRef.current.imports, importPreview.records, catalogue);
        const next = { ...stateRef.current, imports: merged.records, douban: { ...stateRef.current.douban, state: 'imported', lastSyncAt: new Date().toISOString(), message: `已导入 ${merged.records.length} 条；匹配 ${merged.matched} 条，待匹配 ${merged.pending} 条。` } };
        if (await commit(next)) { setImportPreview(null); setImportText(''); setSkipped([]); setToast(`新增 ${merged.added} 条，更新 ${merged.updated} 条；已匹配记录开始参与推荐。`); }
    }
    async function syncDouban(mode = 'collect', start = 0) {
        if (importBusy) return; setImportBusy(true); setMessage('');
        try {
            const r = await fetch('/api/douban', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ userInput: doubanInput, mode, start }) });
            const d = await r.json() as DoubanResult & { error?: string }; if (!r.ok) throw new Error(d.error ?? '无法读取豆瓣'); setDoubanResult({ ...d, mode });
            const merged = d.status === 'ok' ? mergeImported(stateRef.current.imports, d.records, catalogue) : null;
            const saved = await commit({ ...stateRef.current, imports: merged?.records ?? stateRef.current.imports, douban: { userId: doubanInput, lastSyncAt: d.retrievedAt ?? stateRef.current.douban.lastSyncAt, state: d.status, message: d.message } }, false);
            if (d.status === 'ok' && saved) { setSkipped([]); setToast(`已保存本页 ${d.records.length} 条；累计 ${merged?.matched ?? 0} 条匹配到片库`); }
        } catch (e) { setMessage(e instanceof Error ? e.message : '豆瓣暂时无法连接'); } finally { setImportBusy(false); }
    }
    function exportData() {
        const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify({ app: 'getnewmovie-private', exportedAt: new Date().toISOString(), state }, null, 2)], { type: 'application/json' })); a.download = '我的私人观影记录.json'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    }
    async function clearData() {
        const clean: MovieState = { feedback: [], imports: [], catalogueExtensions: [], seedTags: [], douban: { userId: '', state: 'not-connected' }, context: { mood: 'any', maxMinutes: null, query: '' } };
        if (await commit(clean, false)) { discoverRequest.current++; setDiscoverBusy(false); setShowReset(false); setUndo(null); setExtras([]); setSkipped([]); setDoubanInput(''); setDoubanResult(null); setQueryInput(''); setToast('已清空私人观影与偏好记录'); }
    }
    async function manualMatch(m: Movie) { if (!matchRecord) return; const next = { ...stateRef.current, imports: stateRef.current.imports.map(r => r.key === matchRecord.key ? { ...r, matchedId: m.id, matchStatus: 'matched' as const } : r) }; if (await commit(next)) { setMatchRecord(null); setMatchQuery(''); setToast('已确认是同一部电影，记录开始参与推荐'); } }
    function goTab(id: string) { setTab(id); window.scrollTo({ top: 0 }); }

    return <div className="app-shell">
        <header className="topbar"><button className="brand" onClick={() => goTab('feed')} aria-label="回到推荐"><span className="brand-icon"><Film size={23} /></span><span>今晚这一部<small>GETNEWMOVIE · PRIVATE</small></span></button><nav className="desktop-nav" aria-label="主要页面">{tabs.map(t => <button key={t.id} className={tab === t.id ? 'active' : ''} onClick={() => goTab(t.id)}><t.icon size={17} />{t.label}</button>)}</nav><span className="private-label"><ShieldCheck size={14} />仅你可见</span></header>
        <main>
            {message && <div className="error-banner" role="alert"><Info size={18} /><span>{message}</span>{login && <a href="/signin-with-chatgpt?return_to=/" target="_top">登录私人页面</a>}{!connected && !login && <button onClick={() => window.location.reload()}>重试连接</button>}<button onClick={() => setMessage('')} aria-label="关闭提示"><X size={17} /></button></div>}
            {!ready && <div className="loading-screen"><LoaderCircle className="spin" /><p>正在取回你的私人片单</p></div>}
            {ready && tab === 'feed' && <>
                <section className="intro"><div><p className="eyebrow">少一点纠结 · 多一部喜欢</p><h1>今晚，从这一部开始。</h1></div><div className="sync-indicator">{saving ? <LoaderCircle className="spin" size={15} /> : connected ? <Cloud size={16} /> : <CloudOff size={16} />}<span>{saving ? '保存中' : connected ? '私人记录已连接' : '等待连接'}</span></div></section>
                <div className="context-row"><div className="mood-chips">{moods.map(([id, label]) => <button disabled={busy} className={state.context.mood === id ? 'selected' : ''} key={id} onClick={() => changeContext(id)}>{label}</button>)}</div><label className="duration-select"><span>时长</span><select aria-label="今晚最多看多久" value={state.context.maxMinutes ?? 0} onChange={e => changeContext(undefined, Number(e.target.value) || null)} disabled={busy}><option value={0}>不限</option><option value={90}>90 分钟内</option><option value={120}>2 小时内</option><option value={150}>2.5 小时内</option></select><ChevronDown size={14} /></label></div>
                {state.context.maxMinutes && <p className="duration-note">按目录版本片长筛选；标有“约”的时长是参考值，开看前请核对你使用的版本。</p>}
                {movie ? <div className="recommend-layout"><section className="film-card" aria-label="当前推荐电影">
                    <div className={'film-visual ' + (movie.id === 'rounders' ? 'rounders' : '')} onPointerDown={e => { pointer.current = { x: e.clientX, y: e.clientY }; }} onPointerUp={e => { if (!pointer.current || busy) return; const dx = e.clientX - pointer.current.x, dy = e.clientY - pointer.current.y; pointer.current = null; if (dy < -90 && Math.abs(dy) > Math.abs(dx)) skip(); else if (dx > 110 && Math.abs(dx) > Math.abs(dy)) void react(movie, 'wish'); else if (dx < -110 && Math.abs(dx) > Math.abs(dy)) skip(); }} onPointerCancel={() => { pointer.current = null; }}>
                        {movie.backdropUrl ? <img key={movie.id} className="backdrop" src={movie.backdropUrl.startsWith('/') && !movie.backdropUrl.startsWith('//') ? movie.backdropUrl : safeUrl(movie.backdropUrl)} alt={movie.title + '剧照'} draggable={false} /> : safeUrl(movie.posterUrl) ? <img key={movie.id} className="backdrop poster-backdrop" src={safeUrl(movie.posterUrl)} alt={movie.title + '海报'} onError={e => { e.currentTarget.style.opacity = '0'; }} /> : <div className="typographic-poster"><span>{movie.originalTitle ?? movie.title}</span><Film size={82} strokeWidth={.6} /></div>}
                        <div className="image-shade" /><div className="film-top"><span className="pick-label"><Sparkles size={13} />{current.exploration ? '换个方向试试' : insight.ratedCount ? '根据你的评分挑选' : '今晚先看这部'}</span><button className="round-button" aria-label="查看影片资料" onClick={() => setDetail(movie)}><Info size={18} /></button></div>
                        <div className="film-titles"><div className="film-metadata"><span>{movie.year}</span><span>{runtimeText(movie)}</span><span>{movie.genres.slice(0, 2).join(' / ')}</span></div><h2>{movie.title}</h2><p className="english-title">{movie.originalTitle}</p><p className="film-hook">{movie.hook}</p><div className="film-tags">{movie.tags.slice(0, 4).map(t => <span key={t}>{tagLabels[t] ?? t}</span>)}</div></div>
                    </div>
                    <div className="decision-bar"><button disabled={busy} className="decision secondary" onClick={() => react(movie, 'nope')}><X size={21} /><span>没兴趣</span></button><button disabled={busy} className="decision secondary" onClick={() => { setRatingMovie(movie); setRating(null); }}><CheckCheck size={21} /><span>看过</span></button><button disabled={busy} className="decision primary" onClick={() => react(movie, 'wish')}><Heart size={22} /><span>想看这部</span></button><button disabled={busy} className="decision skip" onClick={skip} title="仅跳过这一轮，不影响口味"><SkipForward size={20} /><span>下一部</span></button></div>
                </section><aside className="reason-panel"><div className="reason-heading"><span className="mini-line" /><p className="eyebrow">为什么是它</p></div><h3>{insight.ratedCount ? '从你的真实反应出发' : '先从一条有依据的线索出发'}</h3><p className="reason-main">{!insight.ratedCount && movie.tags.includes('poker') && state.seedTags.includes('poker') ? '你启用了扑克兴趣线索。这部围绕牌桌上的选择展开，可作为一个候选。' : current.reasons.slice(0, 2).join('。')}</p><div className="expectation"><span>开看前知道</span><p>{movie.tradeoff}</p></div><div className="source-links"><a href={filmLink(movie)} target="_blank" rel="noreferrer"><Search size={15} />豆瓣资料</a><button onClick={() => setDetail(movie)}><Info size={15} />更多信息</button></div><div className="quiet-divider" /><div className="learning-note"><span className="tiny-icon"><Compass size={18} /></span><div><strong>{insight.ratedCount ? `已经记住 ${insight.ratedCount} 部评分` : '口味从这一刻开始积累'}</strong><p>{insight.ratedCount ? '你的新反馈会重新调整下一部，也会留出不同题材。' : '看过不等于喜欢。打过分的电影，才会成为更强的依据。'}</p></div></div><div className="small-stats"><span><strong>{watched}</strong>看过</span><span><strong>{wishes}</strong>想看</span><span><strong>{catalogue.length}</strong>候选影片</span></div>{undo && <button className="text-button" disabled={busy} onClick={undoLast}><Undo2 size={15} />撤销上次反馈</button>}</aside></div> : <div className="empty-state"><Film size={42} /><h2>这一轮的候选看完了</h2><p>保留你的已看记录，可以重看本轮跳过的候选，或扩展实时片库。</p><div className="inline-actions"><button className="primary-button" onClick={() => setSkipped([])}>重新浏览本轮</button><button className="secondary-button" disabled={discoverBusy || busy} onClick={() => loadMore()}>{discoverBusy ? '正在读取' : '扩展片库'}</button></div></div>}
                <div className="under-feed"><span>上滑或点下一部；想看与评分会被记住</span><button onClick={() => goTab('douban')}><Link2 size={15} />{state.imports.length ? `已导入 ${state.imports.length} 条豆瓣记录` : '导入豆瓣，先避开你看过的'}</button></div>
                <section className="next-section"><div className="section-title"><h3>也给今晚留一点选择</h3><span>不同方向，随手看看</span></div><div className="alternative-grid">{ranked.slice(1, 5).map(item => <button className="alternative" key={item.movie.id} onClick={() => setDetail(item.movie)}><div className={'mini-art tone-' + (item.movie.year % 4)}>{safeUrl(item.movie.posterUrl) ? <img src={safeUrl(item.movie.posterUrl)} alt="" onError={e => { e.currentTarget.style.opacity = '0'; }} /> : <Film size={28} strokeWidth={1} />}</div><div><span>{item.movie.genres.slice(0, 2).join(' / ')}</span><strong>{item.movie.title}</strong><small>{item.movie.year} · {runtimeText(item.movie)}</small></div><ChevronRight size={16} /></button>)}</div></section>
                <form className="quick-query" onSubmit={applyQuery}><Search size={18} /><input aria-label="这次想看什么" value={queryInput} onChange={e => setQueryInput(e.target.value)} placeholder="输入题材关键词：历史、科幻、喜剧……" maxLength={200} /><button disabled={busy}>调整</button></form><p className="fine-print">按题材关键词与反馈排序；不会把匹配分包装成“你有多少概率喜欢”。</p>
            </>}

            {ready && tab === 'list' && <section className="workspace-page"><div className="page-heading"><p className="eyebrow">把想看的留下</p><h1>我的片单</h1><p>记录属于你，手机和电脑用同一账号即可继续。</p></div><div className="list-toolbar"><div className="segmented">{[['wish', '想看'], ['seen', '看过'], ['nope', '没兴趣']].map(([id, label]) => <button key={id} className={listMode === id ? 'selected' : ''} onClick={() => setListMode(id)}>{label}<span>{feedback.filter(f => f.status === id).length}</span></button>)}</div><label className="search-box"><Search size={17} /><input aria-label="搜索片单" placeholder="搜索片名" value={search} onChange={e => setSearch(e.target.value)} /></label></div><div className="library-grid">{list.map(m => { const f = feedback.find(x => x.movieId === m.id); return <article className="library-card" key={m.id}><button className="library-cover" onClick={() => setDetail(m)}>{safeUrl(m.posterUrl) ? <img src={safeUrl(m.posterUrl)} alt={m.title + '海报'} onError={e => { e.currentTarget.style.opacity = '0'; }} /> : <div className={'cover-type tone-' + m.year % 4}><Film size={40} /><span>{m.originalTitle ?? m.title}</span></div>}</button><div className="library-info"><h3>{m.title}</h3><span>{m.year} · {runtimeText(m)}</span>{f?.rating && <p className="gold-stars">{'★'.repeat(f.rating)}{'☆'.repeat(5 - f.rating)}</p>}<button className="text-button" disabled={busy} onClick={() => { setRatingMovie(m); setRating(f?.rating ?? null); }}>{listMode === 'seen' ? '修改评分' : '标记看过'}</button></div></article>; })}</div>{!list.length && <div className="empty-state"><Bookmark size={38} /><h2>这里还没有电影</h2><p>在推荐页点“想看”，或者导入豆瓣记录，就会出现在这里。</p><button className="primary-button" onClick={() => goTab('feed')}>回到推荐</button></div>}<p className="fine-print">已导入但尚未匹配的 {pending} 条记录保存在豆瓣页，不会被误当成已确认影片。</p></section>}

            {ready && tab === 'douban' && <section className="workspace-page"><div className="page-heading"><p className="eyebrow">从你已经看过的开始</p><h1>{state.imports.length ? '你的豆瓣观影档案' : '连接你的豆瓣片单'}</h1><p>{state.imports.length ? `已保存 ${state.imports.length} 条记录；看过用来避开重复，个人评分用来认识口味。` : '看过用来避开重复；你的个人评分用来认识口味。'}</p></div><div className="integration-grid"><div className="surface-panel"><div className="panel-icon douban-logo">豆</div><h2>{state.imports.length ? '继续更新豆瓣记录' : '用主页或 ID 读取'}</h2><p>{state.imports.length ? '现有记录已保存。可按需尝试读取后续新增记录；接口受限时不会影响已有片单。' : '填写个人主页链接，也可以直接填昵称下方的 ID。'}</p><label className="input-label">豆瓣主页 / ID<input value={doubanInput} onChange={e => setDoubanInput(e.target.value)} placeholder="例如：豆瓣个人主页上的数字 ID" maxLength={300} /></label><div className="inline-actions"><button className="primary-button" disabled={busy || importBusy || !doubanInput.trim()} onClick={() => syncDouban()}>{importBusy ? <LoaderCircle size={16} className="spin" /> : <RefreshCw size={16} />}读取看过</button><button className="secondary-button" disabled={busy || importBusy || !doubanInput.trim()} onClick={() => syncDouban('wish')}>读取想看</button><button className="text-button" disabled={busy || importBusy || !doubanInput.trim()} onClick={() => syncDouban('recent')}>读取近期</button></div>{(doubanResult || state.douban.message) && <div className={'import-status ' + ((doubanResult?.status ?? state.douban.state) === 'ok' ? 'success' : '')}><Info size={17} /><p>{doubanResult?.message ?? state.douban.message}</p></div>}{doubanResult?.hasMore && <button className="secondary-button" disabled={busy || importBusy} onClick={() => syncDouban(doubanResult.mode, doubanResult.nextStart)}>继续读取下一页</button>}<p className="fine-print">只读取公开记录。豆瓣要求登录或安全验证时停止；近期订阅不等于完整历史。无需提供密码或 Cookie。</p></div><div className="surface-panel"><span className="panel-icon"><Upload size={24} /></span><h2>{state.imports.length ? '补充或更新片单文件' : '导入你自己的记录'}</h2><p>支持 CSV、JSON、保存的豆瓣网页和文字。先预览，再确认。</p><label className="upload-area"><Upload size={24} /><strong>选择片单文件</strong><span>CSV / JSON / HTML / TXT · 最大 5 MB</span><input aria-label="选择豆瓣片单文件" type="file" accept=".csv,.json,.html,.htm,.txt,.xml" onChange={e => { const f = e.target.files?.[0]; if (f) void readFile(f); e.target.value = ''; }} /></label><details className="paste-details"><summary>或者粘贴片单文字<ChevronDown size={15} /></summary><textarea aria-label="粘贴片单文字" value={importText} onChange={e => setImportText(e.target.value)} placeholder={'每行一部，例如：\n电影名称 (1998) ★★★★★\n另一部电影 (2020)'} /><button className="secondary-button" onClick={previewText} disabled={!importText.trim()}>预览文字</button></details><details className="help-details"><summary>怎样导出完整记录？</summary><p>电脑端可用豆瓣记录导出工具生成文件，再在手机打开这里上传。也可以复制“看过”页面文字。只有片名、没有年份或条目 ID 时，会保留为待匹配。</p><a href="https://github.com/niall133/dou_archive" target="_blank" rel="noreferrer">查看开源导出工具说明<ExternalLink size={13} /></a></details></div></div>
                <section className="surface-panel imports-panel"><div className="section-title"><div><h2>已保存的豆瓣记录</h2><p>{state.imports.length} 条记录 · {matched} 条已匹配 · {pending} 条待匹配</p></div><button className="secondary-button" disabled={!connected} onClick={exportData}><Download size={15} />导出我的数据</button></div>{state.imports.length ? <div className="import-list">{state.imports.slice(0, 120).map(r => <div className="import-row" key={r.key}><div><strong>{r.title}</strong><span>{r.year ?? '年份待补'} · {r.status === 'seen' ? '看过' : r.status === 'wish' ? '想看' : '在看'} {r.rating ? ' · ' + '★'.repeat(r.rating) : ''}</span></div>{r.matchedId ? <span className="match-pill"><Check size={13} />已匹配</span> : <button className="text-button" onClick={() => { setMatchRecord(r); setMatchQuery(r.title); }}>确认匹配</button>}</div>)}{state.imports.length > 120 && <p className="fine-print">页面显示前 120 条；全部 {state.imports.length} 条已保存，导出可查看全量。</p>}</div> : <div className="compact-empty">导入成功后，这里会显示实际记录与匹配结果。</div>}</section>
            </section>}

            {ready && tab === 'taste' && <section className="workspace-page"><div className="page-heading"><p className="eyebrow">推荐为什么会改变</p><h1>正在认识你的口味</h1><p>每一次想看、评分和没兴趣，都会参与下一轮排序。</p></div><div className="taste-grid"><div className="surface-panel"><h2>当前的依据</h2><div className="profile-counts"><div><strong>{insight.ratedCount}</strong><span>实际评分</span></div><div><strong>{watched}</strong><span>已看排除</span></div><div><strong>{wishes}</strong><span>想看电影</span></div></div>{insight.topTags.length ? <div className="taste-bars">{insight.topTags.slice(0, 8).map(t => <div key={t.name}><span>{tagLabels[t.name] ?? t.name}</span><div><i style={{ width: Math.max(8, Math.min(100, Math.abs(t.weight) * 40)) + '%' }} /></div><small>倾向</small></div>)}</div> : <p className="muted">还没有足够的评分。先对看过的几部电影打分，比填写一大堆抽象问题更有效。</p>}<div className="initial-clue"><strong>可选的初始线索</strong><p>{state.seedTags.includes('poker') ? '你主动启用了扑克兴趣线索。它只是较弱的起点，会随实际评分逐步减弱。' : '当前没有启用初始线索，推荐主要参考你的真实反馈。'}</p><button className="text-button" disabled={busy} onClick={() => commit({ ...stateRef.current, seedTags: state.seedTags.length ? [] : ['poker'] })}>{state.seedTags.length ? '不再使用这条线索' : '启用扑克兴趣线索'}</button></div></div><div className="surface-panel"><h2>你可以这样教会它</h2><div className="how-row"><Heart size={20} /><div><strong>想看</strong><p>留下影片，并给相关题材一个较弱的正向信号。</p></div></div><div className="how-row"><Star size={20} /><div><strong>看过 + 评分</strong><p>4–5 星提高相似方向，1–2 星降低；3 星和未评分不等于喜欢。</p></div></div><div className="how-row"><SkipForward size={20} /><div><strong>下一部</strong><p>这轮先跳过。不会因为今天没心情，就改变你的长期偏好。</p></div></div><div className="how-row"><Compass size={20} /><div><strong>留一点新方向</strong><p>连续推荐中穿插探索候选，避免一直只刷同一类。</p></div></div><p className="fine-print">这是会随反馈更新的内容推荐。还没有足够的真实记录来验证“最适合”或预测喜爱概率。</p></div></div>
                <section className="surface-panel expand-panel"><div><h2>把片库再打开一点</h2><p>当前 {catalogue.length} 部候选。实时扩展读取 Apple 美国区目录，来源与内容范围会单独保留。</p></div><div className="expansion-buttons">{[['all', '综合'], ['comedy', '喜剧'], ['scifi', '科幻'], ['drama', '剧情'], ['romance', '爱情'], ['animation', '动画']].map(([id, label]) => <button className="secondary-button" key={id} disabled={discoverBusy || busy} onClick={() => loadMore(id)}>{discoverBusy ? <LoaderCircle size={13} className="spin" /> : <Plus size={14} />} {label}</button>)}</div></section><section className="surface-panel data-settings"><div><h2>记录由你掌握</h2><p>{lastSaved ? '最近保存：' + new Date(lastSaved).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false }) : '有反馈后会保存到你的私人账户。'}</p></div><div className="inline-actions"><button className="secondary-button" disabled={!connected} onClick={exportData}><Download size={15} />导出数据</button><button className="danger-button" disabled={busy} onClick={() => setShowReset(true)}><Trash2 size={15} />清空记录</button></div></section>
            </section>}
        </main>
        <footer className="site-footer"><span>GETNEWMOVIE · PRIVATE EDITION</span><span><ShieldCheck size={12} />私人口味，慢慢积累</span><a href="https://github.com/yimou408-spec/getnewmovie" target="_blank" rel="noreferrer">基于原项目</a></footer>
        <nav className="mobile-nav" aria-label="手机导航">{tabs.map(t => <button key={t.id} className={tab === t.id ? 'active' : ''} onClick={() => goTab(t.id)}><t.icon size={21} /><span>{t.label}</span></button>)}</nav>
        {toast && <div className="toast" role="status"><Check size={16} />{toast}</div>}
        {ratingMovie && <div className="modal-backdrop" onClick={() => setRatingMovie(null)}><section className="modal rating-modal" role="dialog" aria-modal="true" aria-label="给电影评分" onClick={e => e.stopPropagation()}><button className="close-modal" aria-label="关闭评分" onClick={() => setRatingMovie(null)}><X size={20} /></button><p className="eyebrow">看过之后，你怎么想</p><h2>{ratingMovie.title}</h2><p>不打分也可以，只记住看过。</p><div className="rating-stars">{[1, 2, 3, 4, 5].map(n => <button key={n} aria-label={n + ' 星'} onClick={() => setRating(n)}><Star size={39} fill={rating && n <= rating ? 'currentColor' : 'none'} strokeWidth={1.3} /></button>)}</div><p className="rating-caption">{rating ? ['', '不喜欢', '不太喜欢', '还行', '喜欢', '很喜欢'][rating] : '还没选择评分'}</p><button className="primary-button wide" disabled={busy} onClick={() => react(ratingMovie, 'seen', rating)}>{rating ? '记下评分，继续选片' : '只记看过，继续选片'}</button></section></div>}
        {detail && <div className="modal-backdrop" onClick={() => setDetail(null)}><section className="modal detail-modal" role="dialog" aria-modal="true" aria-label="影片资料" onClick={e => e.stopPropagation()}><button className="close-modal" aria-label="关闭资料" onClick={() => setDetail(null)}><X size={20} /></button><p className="eyebrow">{detail.year} · {runtimeText(detail)}</p><h2>{detail.title}</h2><p className="detail-original">{detail.originalTitle}</p><p>{detail.hook}</p><p className="detail-caveat">{detail.tradeoff}</p><dl><dt>导演</dt><dd>{detail.director ?? '待补充'}</dd><dt>类型</dt><dd>{detail.genres.join(' / ')}</dd><dt>来源</dt><dd>{detail.sourceStatus === 'live' ? '实时目录' : detail.sourceStatus === 'verified' ? '已核对资料' : '基础目录；详细信息以来源页为准'}</dd></dl><div className="source-links"><a href={filmLink(detail)} target="_blank" rel="noreferrer">豆瓣资料<ExternalLink size={13} /></a>{safeUrl(detail.sourceUrl) && <a href={safeUrl(detail.sourceUrl)} target="_blank" rel="noreferrer">影片来源<ExternalLink size={13} /></a>}</div><p className="fine-print">资料链接不表示当地当前可播放；不展示未核验的票价、评分或片源。</p><div className="inline-actions"><button className="primary-button" disabled={busy} onClick={async () => { if (await react(detail, 'wish')) setDetail(null); }}><Heart size={16} />加入想看</button><button className="secondary-button" onClick={() => { setRatingMovie(detail); setRating(null); setDetail(null); }}>我看过</button></div></section></div>}
        {importPreview && <div className="modal-backdrop"><section className="modal import-modal" role="dialog" aria-modal="true" aria-label="确认导入"><button className="close-modal" aria-label="关闭导入" onClick={() => setImportPreview(null)}><X size={20} /></button><p className="eyebrow">先确认，再保存</p><h2>识别到 {importPreview.records.length} 条记录</h2><p>只使用个人评分；空评分保持为空。重复记录会合并。</p>{importPreview.warnings.map((w, i) => <p className="warning-text" key={i}>{w}</p>)}<div className="import-preview-list">{importPreview.records.slice(0, 25).map((r, i) => <div key={i}><strong>{r.title}</strong><span>{r.year ?? '年份待补'} · {r.status === 'seen' ? '看过' : r.status === 'wish' ? '想看' : '在看'} · {r.rating ? r.rating + ' 星' : '未评分'}</span></div>)}</div><button className="primary-button wide" disabled={busy || !importPreview.records.length} onClick={confirmImport}>确认导入 {importPreview.records.length} 条</button></section></div>}
        {matchRecord && <div className="modal-backdrop"><section className="modal match-modal" role="dialog" aria-modal="true" aria-label="匹配电影"><button className="close-modal" onClick={() => setMatchRecord(null)} aria-label="关闭匹配"><X size={20} /></button><h2>确认是同一部电影</h2><p>待匹配：{matchRecord.title} {matchRecord.year ?? ''}</p><input aria-label="搜索要匹配的电影" value={matchQuery} onChange={e => setMatchQuery(e.target.value)} placeholder="搜索中文或原文片名" /><div className="match-results">{catalogue.filter(m => [m.title, m.originalTitle ?? ''].some(t => t.toLowerCase().includes(matchQuery.toLowerCase()))).slice(0, 20).map(m => <button key={m.id} disabled={busy} onClick={() => manualMatch(m)}><strong>{m.title}</strong><span>{m.year} · {m.director}</span></button>)}</div><p className="fine-print">片库里找不到时，继续保留原记录，不会猜测或丢弃。</p></section></div>}
        {showReset && <div className="modal-backdrop"><section className="modal" role="dialog" aria-modal="true" aria-label="清空记录确认"><h2>清空私人观影记录？</h2><p>这会清除已看、想看、评分、导入片单和初始兴趣线索。可以先导出备份。</p><div className="inline-actions"><button className="secondary-button" onClick={() => setShowReset(false)}>保留记录</button><button className="danger-button" disabled={busy} onClick={clearData}>确认清空</button></div></section></div>}
    </div>;
}

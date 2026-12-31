
        // ================= 大文档分块渲染（阅读页） =================
        // 2026-10-30：2.6 MB 的文档打开时主线程整段卡 3.8 秒（Chrome）/ 5.3 秒（Playwright WebKit），期间点哪都没反应。
        // 卡的是三件事一口气做完：marked 把整篇解析成 HTML、DOMPurify 把整篇 HTML 净化一遍、浏览器把 1.5 万个元素一次排版。
        // 做法学 CodeMirror 6：它的解析器就在主线程上跑，但按时间片来——一次最多干二三十毫秒就把主线程让出来
        // （@codemirror/language 源码里的 Work 常量：Apply = 20、MinSlice = 25 ms，空闲时用 requestIdleCallback 接着做）。
        //   ① 按 marked 自己的块级切分（只切块、不解析行内、不出 HTML）找出顶层块之间所有能切开的地方；
        //   ② 拼成一批批，每批各走一遍完整的 marked.parse——postprocess 里的 DOMPurify 照常净化，XSS 安全约束不变；
        //      加工（标题锚点、代码块按钮）在还没挂上去的那批上做完，再整批挂到正文末尾；
        //   ③ 一个时间片里能做几批做几批，满 SLICE_MS 就让出一帧：这一帧里浏览器排版刚挂上的内容、响应滚动和点击。
        // 第一屏几十毫秒就出来，后面的边读边往下长。整篇渲染完以后，正文的 HTML 跟原来一次渲染出来的逐字相同（对比测试钉着）。
        //
        // 下面这几种不切（返回 null，照旧整篇一次渲染）：
        //   · 字数和结构成本都低的小文档（complexDocument）；
        //   · 未被 noteChunks 接管的脚注定义——脚注编号全文统一、脚注区在文末，分开解析会每块各编各的；
        //   · 一个能切的地方都没有的。
        // 已知局限：单独一块就特别大的（复杂表格、一个代码块）没法再切，那一块仍然一次做完。
        //
        // 每块多大不写死：同样 16K 字，纯文字解析 + 净化约 5 ms，满是公式的要 500 ms（KaTeX 排版慢几十倍，2026-10-30 实测）。
        // 所以先在「每一个能切的地方」都切开（pieces），渲染时再按刚才实测的速度（毫秒/字）决定下一批拼几块，
        // 让每一批大约 BATCH_MS；一个时间片满 SLICE_MS 就让出一帧。
        // SLICE_MS：解析在页面外，让出很便宜，所以时间片固定。浏览器把超过 50 ms 的任务算「长任务」（W3C Long Tasks 规范），取 32 ms 留点余量。
        // 2026-11-02 实测 2.5 MB 文档：16 ms 总时长多约 0.6 秒，40 ms 总时长和最长任务都接近上一版；原来按重排时间放大到 150 ms，最长任务 500 ms。
        // MAX_BATCH_MS：批下限 MIN_BATCH_CHARS 最多把一批撑到多久。55 ms 是本次折中值、没有官方出处：150 ms 时公式文档的长任务到 450 ms，普通文档在慢设备上切太碎的问题 此前 80 ms 也挡得住。
        const SLICE_MS = 32, BATCH_MS = 10, MAX_BATCH_MS = 55;
        let MIN_BATCH_CHARS = 16 * 1024;
        const MAX_FLUSH_CHARS = 64 * 1024;   // 一次最多挂这么多。加了等帧之后 64K 比 128K 总时长和最长任务都好（2026-11-02 实测）
        const APP_BUILD = '2026-12-31b';   // 改 index.html 上线时手动改，真机靠它认版本
        const MIN_CHUNKED_CHARS = 32 * 1024;
        // ================= 让「^ 开头」的规则在 Safari 上只看开头 =================
        // 2026-12-30：Safari 内核打开 2.5 MB 的文档，第一屏出来之前就整页冻住几分钟；同一份在 Chrome 上没事。
        // marked 每认一块，都拿 table / html / hr / blockquote / lheading 这些正则去试「剩下的全文」。它们都以 ^ 开头，
        // 开头对不上本该立刻放弃，Chrome 是这样；可 WebKit 的正则引擎碰到某些写法就不做这个优化，从每一个位置都试一遍才认输
        // （测出来的一种是「括号组至少重复几次」，比如分隔线规则里的 (?:-[\t ]*){3,}，表格、引用两条里也嵌着它）。于是每认一块的代价 = 剩下的全文长度，
        // 块数 × 全文长度，平方级：WebKitGTK 2.52 实测 0.2 / 0.4 / 0.8 MB 分别卡 1.7 / 6 / 24 秒。
        // 加粘连标志 y（只在 lastIndex 处匹配），每次先把 lastIndex 归零，跟原来「^ 且不带 m」的意思一模一样，只是不许引擎往后找。
        // 只改「每个顶层分支都以 ^ 开头、不带 g / m」的规则，别的原样不动。规则表是 marked 全局共用的，改一次各个实例都生效。
        // 升级 marked 后这段照样适用，别删；tests/anchor.cjs 核对改前改后逐条结果相同，并在 WebKit 上查有没有退回平方级。
        function anchorsEveryBranch(source) {
            let depth = 0, inClass = false, atStart = true;
            for (let i = 0; i < source.length; i++) {
                const c = source[i];
                if (atStart) { if (c !== '^') return false; atStart = false; continue; }
                if (c === '\\') i++;
                else if (inClass) inClass = c !== ']';
                else if (c === '[') inClass = true;
                else if (c === '(') depth++;
                else if (c === ')') depth--;
                else if (c === '|' && !depth) atStart = true;
            }
            return !atStart;
        }
        function onlyAtStart(re) {
            if (/[gmy]/.test(re.flags) || !anchorsEveryBranch(re.source)) return re;
            const fast = new RegExp(re.source, re.flags + 'y');
            fast.exec = function (text) { this.lastIndex = 0; return RegExp.prototype.exec.call(this, text); };   // test() 也走这里（规范如此）
            return fast;
        }
        // 行内规则不动：它们只看一段里的字，没有「剩下的全文」这个问题
        if (window.parserReady) for (const rules of Object.values(marked.Lexer.rules.block))
            for (const name of Object.keys(rules)) if (rules[name] instanceof RegExp) rules[name] = onlyAtStart(rules[name]);
        // 「标题下面画一行 === 或 ---」这条规则，在 Safari 上是一个字一个字慢慢试的：2.5 MB 文档全是普通段落也要白花 0.7 秒。
        // 它要配上，这一段里必须有一行以 = 或 - 开头（前面最多三个空格），而且中间不能隔空行。先快速看一眼，没有就不用试了；
        // 拿不准的一律交给原来的正则，所以只会少做无用功，不会改变结果。
        // 最多往下看 20 行：全文没有空行的文档要是一直找下去，每块都扫到文末，又成了平方级（bigdoc.cjs 的 noblank 查出来的）。
        function mayHaveUnderline(text) {
            for (let p = text.indexOf('\n'), lines = 0; p !== -1; p = text.indexOf('\n', p + 1)) {
                if (++lines > 20) return true;
                let q = p + 1, c;
                while ((c = text.charCodeAt(q)) === 32 || c === 9) q++;
                if (c === 61 || c === 45) return true;
                if (c === 10 || q >= text.length) return false;
            }
            return false;
        }
        if (window.parserReady) for (const rules of Object.values(marked.Lexer.rules.block)) {
            const re = rules.lheading, exec = re.exec;
            if (re instanceof RegExp && !re.quick) { re.quick = true; re.exec = function (text) { return mayHaveUnderline(text) ? exec.call(this, text) : null; }; }
        }
        let blockLexMarked = null;
        // 「探针」：一个永远不匹配的块级扩展。marked 每认一个块之前都先问一遍块级扩展（会把剩下的原文和正在填的 token 数组传进来），
        // 借这一下记下：这一块从原文第几个字开始、此刻顶层已经有几个 token、已经认到几个链接定义。
        // 只记顶层（传进来的数组就是我们给的那一个）；引用块、列表里面的不记。
        // 不能拿 token 的 raw 拼回原文来找边界：marked 15 不把链接定义放进 token 列表，被截断的段落续行合并时 raw 还会多插一个换行。
        // 链接定义数不能每块现数 Object.keys(links)：块数 × 定义数，平方级（审查实测 5000 个定义的文档切分卡 2.9 秒）。
        // 改成下面 def 分词器每认出一个定义就记一笔（probeDefs），探针只读它的长度。
        let probeTop = null, probeLog = [], probeDefs = [];
        const chunkProbeExtension = {
            name: 'chunkProbe',
            level: 'block',
            tokenizer(src, tokens) {
                if (tokens === probeTop || markBlocks && tokens === this.lexer.tokens) probeLog.push(src.length, tokens.length, probeDefs.length);
                return undefined;
            }
        };
        // 正式渲染编辑预览时也要知道每一块在原文里的确切位置（annotateBlocks）。只有 markBlocks 开着才记
        if (window.parserReady) marked.use({ extensions: [chunkProbeExtension] });
        // 只给切分用的那个实例：照原样认链接定义（直接调 marked 自带的实现），认出一个就记下它的名字和原文
        const chunkDefTokenizer = {
            def(src) {
                const t = marked.Tokenizer.prototype.def.call(this, src);
                if (t) probeDefs.push(t);
                return t;
            }
        };
        // 链接名按 marked 的规则规范化（转小写、连续空白并成一个空格），引用和定义两边用同一个函数
        const normLabel = s => s.toLowerCase().replace(/\s+/g, ' ');
        // 返回 { pieces, head }：pieces 按顺序拼起来就是原文，相邻两片之间都是能切开分别解析的地方；
        // head 是每批开头要补上的链接定义（没有就是空串）。不切时返回 null。
        // 只切块的那一次分词。预览切分和编辑页目录要的是同一份东西，留着最近一次的结果，同一篇内容不分两遍
        let blockLexed = null;
        function blockLex(src) {
            if (blockLexed && blockLexed.src === src) return blockLexed;
            // 用单独的实例，只带会影响「块怎么切」的公式扩展（没有自己的状态）和探针。
            // 不能用全局 marked 的分词：脚注扩展把状态存在自己身上，只有完整的 marked.parse 才复位（见 sourceHeadings 的说明）。
            // 探针放最后：marked 把后注册的块级扩展排在前面先问，探针得排第一个才每块都问得到。
            blockLexMarked = blockLexMarked || new marked.Marked({ gfm: true, breaks: true }, { extensions: [mathBlockExtension, mathExtension, chunkProbeExtension], tokenizer: chunkDefTokenizer });
            const lexer = new marked.Lexer(blockLexMarked.defaults), top = [];
            probeTop = top; probeLog = []; probeDefs = [];
            try {
                lexer.blockTokens(src, top);   // 只切块：不跑行内分词，也不产出 HTML
                probeLog.push(0, top.length, probeDefs.length);
                return blockLexed = { src, lexer, top, log: probeLog, defTokens: probeDefs };
            } finally { probeTop = null; probeLog = []; probeDefs = []; }
        }
        // 没有空行的长文（日志、小说 txt）整个是一个段落，marked 处理段落的代价跟长度平方成正比：400 KB 卡 2.6 秒，
        // 几 MB 就像死机。超过 64K 字的段落在行首切成 16K 左右一截，各自解析，显示时截与截之间不留段距。
        // 下一行必须是「单独开头也仍然是普通文字」的（字母、数字、汉字、方括号开头，且不像列表、链接定义），
        // 尽量切在反引号、$、** 都成对的地方，免得把一个跨行的代码或公式切成两半。
        const LONG_PARAGRAPH = 65536;
        const PLAIN_LINE = /(?!\d{1,9}[.)](?:\s|$)|\[[^\]\n]*\]:)[\p{L}\p{N}[]/uy;
        const evenMarks = s => !((s.match(/[`$]/g) || []).length % 2 || (s.match(/\*\*|~~/g) || []).length % 2);
        function splitLongParagraph(text) {
            const out = [];
            let from = 0;
            while (text.length - from > LONG_PARAGRAPH / 2) {
                let cut = -1;
                for (let p = text.indexOf('\n', from + 16384); p !== -1 && p < text.length - 1; p = text.indexOf('\n', p + 1)) {
                    PLAIN_LINE.lastIndex = p + 1;
                    if (!PLAIN_LINE.test(text)) continue;
                    if (cut < 0) cut = p + 1;
                    if (evenMarks(text.slice(from, p + 1))) { cut = p + 1; break; }
                    if (p - from > LONG_PARAGRAPH / 2) break;
                }
                if (cut < 0) break;
                out.push(text.slice(from, cut)); from = cut;
            }
            out.push(text.slice(from));
            return out;
        }
        // force：编辑预览不管多短都切（见 preview.js）；阅读页短文整篇一次渲染更快
        function splitForChunkedRender(body, force = false) {
            if (!force && !complexDocument(body)) return null;
            // 脚注定义：行首（前面可以有引用块的 > 和列表标记）出现 [^名字]: 就不切。
            // 写在引用块、列表里的 `> [^1]: …` 第一版漏了，被当成链接定义补到每一批开头、每批各冒出一个脚注区（第二轮审查查出）；
            // 第二版改成「文中任何位置」，代码里的 /[^a-z]:/ 也算，技术文档整篇不切（第三轮审查查出）。
            // 下面分完词还有一道：以 marked 登记的链接表为准（见 defs 那里）
            // 引用块和列表可以任意顺序套（`1. > [^1]: …`）。下面链接表那道兜不住这种：定义内容有空格时不是合法的链接定义，不会登记
            if (/^[ \t]*(?:(?:>|[-*+]|\d{1,9}[.)])[ \t]*)*\[\^[^\]\n]+\]:/m.test(body)) return null;
            const src = body.replace(/\r\n|\r/g, '\n');
            const { lexer, top, log, defTokens } = blockLex(src);
            // 第 j 步：从原文 start[j] 开始认一块；cnt[j] 是认之前顶层已有几个 token
            const n = log.length / 3 - 1;
            const start = j => src.length - log[3 * j], cnt = j => log[3 * j + 1];
            if (n < 1 || start(0) !== 0) return null;
            // 链接定义：以 marked 最终登记的链接表（lexer.tokens.links）为准，每个名字找出真正被登记的那一条的原文，
            // 渲染时按需补给每一批。不能直接拿分词器认出来的全部定义：marked 15 里「紧跟在段落后面」的定义分词器也认，
            // 但那种会并进段落当正文、不登记（审查修复时我自己差点带进这个错：会补出整篇里本来没有的链接）。
            // 同名的只登记第一条（CommonMark），按 href + title 对上被登记的那条。
            // 写在列表、引用块里的定义一样登记在这张全局表里，所以照样能补（第一版遇到这种整篇不切）。
            const reg = lexer.tokens.links;
            // 切分用的实例没装脚注扩展，脚注定义会被当成名字以 ^ 开头的链接定义登记下来（代码块里的不会）。有就不切
            if (Object.keys(reg).some(k => k.charCodeAt(0) === 94)) return null;
            const defs = new Map();
            for (const t of defTokens) {
                const r = reg[t.tag];
                if (r && !defs.has(t.tag) && r.href === t.href && r.title === t.title) defs.set(t.tag, t.raw.trim());
            }
            if (defs.size !== Object.keys(reg).length) return null;   // 有登记了的却没对上原文（按理不会）：不切
            // markdown 这一层能在第 j 步之前切开的条件：这一步新加了一个 token——也就是没有「接到上一个 token 后面」
            // （单个换行并进上一块、被截断的段落续上、链接定义、相邻的 text 合并）。
            // 上一步并进了上一块没关系：它的内容留在前一片里，切口之后的解析不受影响。
            // 第一版还要求「上一步也新加了 token」，段落被 $$ 截断后 marked 会单独吃掉一个换行（并进上一块），
            // 这种文档于是一处都切不了（2026-10-31 查出；随机对比测试 chunkFuzz 钉着放宽后的结果）。
            // HTML 那一层（切口在不在没闭合的 <details>、<b> 里）这里不管，交给 renderChunked 用浏览器自己的解析器当场核对（见 BATCH_PROBE）。
            // 也不切在空行块前面：空行本来什么都不输出，切在它前面，这一片就以「后面没有空行的段落」结尾，
            // renderChunked 的探针会被当成段落续行吞进去、判成不干净，反复并批（2026-10-31 量到几秒的长任务）。切在空行后面。
            const pieces = [], glue = new Set();   // glue：这一片是上一片那个长段落的下半截
            const heads = [];   // 1~4 级标题，各在第几片：排版一开始就先列出目录（startEarlyToc）
            let from = 0, fromToken = 0;
            const add = (to, toToken) => {
                for (let k = fromToken; k < toToken; k++) collectHeads(top[k], pieces.length, heads);
                const text = src.slice(from, to), solid = text.length > LONG_PARAGRAPH && top.slice(fromToken, toToken).filter(t => t.type !== 'space');
                if (solid && solid.length === 1 && solid[0].type === 'paragraph') splitLongParagraph(text).forEach((part, k) => { if (k) glue.add(pieces.length); pieces.push(part); });
                else pieces.push(text);
                from = to; fromToken = toToken;
            };
            for (let j = 1; j < n; j++) {
                // 只切在行首：start() 截在缩进的「  $$」前面时，前面的空格留在上一块里，切口在行中间。
                // 探针得接在一行开头才能当 HTML 块；原来在这种地方补一个换行，那几个空格就变成了空白行、改了上一段的输出（第二轮审查查出）
                if (cnt(j + 1) > cnt(j) && top[cnt(j)].type !== 'space' && src.charCodeAt(start(j) - 1) === 10) add(start(j), cnt(j));
            }
            add(src.length, top.length);
            if (pieces.length < 2) return null;
            return { pieces, defs, glue, heads, lexer };
        }
        // 引用式链接 [文字][名字] 的定义可能写在别的批里：每批开头补上「这一批里出现过的名字」对应的定义（定义本身不显示任何东西）。
        // 只补用得到的：全补的话 5000 个定义的文档每批都要把 167 KB 的定义重新解析一遍（审查查出）。
        // 方括号里的东西都当候选名字，多补了也不影响显示。名字里本身带方括号或反斜杠的定义（极少见）每批都补，免得漏。
        // 必须补在开头：同名定义按 CommonMark 是「第一个算数」，补在开头的就是全文第一个；
        // 补在末尾还会被前面的 HTML 块把隔开用的空行吞进去，多出空白（2026-10-30 对比测试查出这两处）。
        function defsHeadFor(text, defs) {
            if (!defs.size) return '';
            const used = new Set();
            const re = /\[((?:[^\[\]\\]|\\.)+)\]/g;
            let m;
            while ((m = re.exec(text))) { const k = normLabel(m[1]); used.add(k); used.add(k.trim()); }
            // 按名字查表，不遍历全部定义（遍历的话又是「批数 × 定义数」）。不同名字的定义谁先谁后不影响结果
            if (!defs.special) defs.special = [...defs].filter(([tag]) => /[\[\]\\]/.test(tag)).map(([, raw]) => raw);
            const out = defs.special.slice();
            for (const k of used) { const raw = defs.get(k); if (raw !== undefined && !/[\[\]\\]/.test(k)) out.push(raw); }
            return out.length ? out.join('\n') + '\n\n' : '';
        }
        // 让出主线程：把后面的活排成一个新任务。两个任务之间浏览器通常会处理排着的点击、滚动，到了该出帧的时候也会画一帧，
        // 所以平时不专门等下一帧（原来用 requestAnimationFrame 等，JS 加排版一过 16 ms 就错过这一帧、白等一整帧，实测总时长翻倍）。MessageChannel 不像 setTimeout 连着用会被压到至少 4 ms。
        const yieldChannel = new MessageChannel(), yieldQueue = [];
        yieldChannel.port1.onmessage = () => { const r = yieldQueue.shift(); if (r) r(); };
        // 但规范其实没有保证「两个任务之间一定出帧」：什么时候画由浏览器决定。上面只在电脑上量过。
        // iPhone XS 反馈从点开到看见内容整整冻住 1 分 50 秒（2026-11-01），连侧边栏都没关上，所以加一道保底：
        // 让出过、还超过 MAX_NO_PAINT_MS 没出过帧，就真的等一帧。只看「让出之后帧来没来」，自己跑得久不算。
        const MAX_NO_PAINT_MS = 100;
        let lastFrameAt = 0, lastYieldAt = 0, frameArmed = false;
        function armFrameWatch() {
            if (frameArmed) return;
            frameArmed = true;
            requestAnimationFrame(() => { frameArmed = false; lastFrameAt = performance.now(); });
        }
        // 等到内容真的画出来：rAF 在绘制之前跑，所以要再排一个任务才算画完。页面在后台时 rAF 不跑，有超时兜底
        function nextPaint() {
            return new Promise((resolve) => {
                let done = false;
                const finish = () => { if (done) return; done = true; lastFrameAt = performance.now(); resolve(); };
                requestAnimationFrame(() => { yieldQueue.push(finish); yieldChannel.port2.postMessage(0); });
                setTimeout(finish, 300);
            });
        }
        function yieldToBrowser() {
            armFrameWatch();
            const now = performance.now(), starved = !document.hidden && lastFrameAt && lastFrameAt < lastYieldAt && now - lastFrameAt > MAX_NO_PAINT_MS;
            lastYieldAt = now;
            if (starved) return nextPaint();
            return new Promise((resolve) => { yieldQueue.push(resolve); yieldChannel.port2.postMessage(0); });
        }
        // 占位是一个单独的 HTML 块，后面空一行再接正文；marked 原样输出 HTML 块，连同结尾的两个换行
        const BATCH_SENTINEL = '<div data-mdr-batch></div>\n\n';
        function dropBatchSentinel(box) {
            const s = box.firstChild;
            if (!(s && s.nodeType === 1 && s.hasAttribute('data-mdr-batch'))) {
                const stray = box.querySelector(':scope > [data-mdr-batch]');   // 按理不会走到这里
                if (stray) stray.remove();
                return;
            }
            const t = s.nextSibling;
            s.remove();
            // 占位自己带进来的两个换行（跟后面正文自己的空白可能连成了一个文本节点）
            if (t && t.nodeType === 3 && t.data.startsWith('\n\n')) { t.data = t.data.slice(2); if (!t.data) t.remove(); }
        }
        // 切口干不干净，问浏览器自己的 HTML 解析器（2026-10-31）。
        // 一批的内容末尾放一个探针 <mark data-mdr-probe=随机值>，跟正文一起走 marked → DOMPurify → innerHTML，然后看它落在哪：
        //   · 落在这一批的最外层、而且是最后一个元素：解析到这里时没有任何没闭合的元素（<details>、<p>、<table>…），
        //     也没有「待重新打开」的格式标签（没闭合的 <b> 会在后面每一段里重开，探针会被它包住）——
        //     这时下一批从头解析，跟整篇一次解析走到这里的状态一样，切得干净；
        //   · 别的情况都不干净：被元素或格式标签包住、被挪到没闭合的表格前面（表格「寄养」规则）、
        //     在 <select> 里被丢掉、在没闭合的代码块 / 注释 / <textarea> 里变成了文字、留在没闭合的 <svg>/<math> 里。
        // 选 mark：它不像 div 那样会顺手关掉没闭合的 <p>（那样会把不干净判成干净），插入前又一定会触发「重开格式标签」；
        // 也不在规范「遇到就跳出 SVG / MathML」的那张标签表里——第二版用的 span 在表里，会把没闭合的 <svg> 强行关掉、
        // 自己落回最外层，切口在 <svg> 里面也被判成干净（第二轮审查查出）。mark 留在 SVG 里（DOMPurify 还会把它当成不认识的 SVG 元素删掉），都算不干净。
        // 属性值每次页面加载随机生成，只认最后一个元素：文档里自己写了同名属性的元素既不会被误认，也不会被误删。
        // 写成两行：第一行是单独一个完整开标签，markdown 才把它当成 HTML 块原样输出。
        // 前面不另加空行：探针就放在下一块本来开始的位置，顶替下一块的第一行。加了空行的话，前面的 HTML 块、注释
        // 会把这些空行吞进自己的输出、多出空白（随机对比测试查出）。探针在这里起不了新块时（被前面的段落、列表、表格当成续行吞进去），
        // 它会落在元素里面、判成不干净，只是少切一刀，不会切错。
        // 第一版是用正则数开闭标签来猜，格式标签、多余的结束标签、自动链接 <https://…> 都猜错过（两轮审查 + 随机对比测试查出），
        // 那等于在临摹 HTML 规范；现在判据就是规范本身的实现。
        // 第一行的 <link> 是「载体」：mark 那种 HTML 块按 CommonMark 不能打断段落，标题紧跟在段落后面（中间没空行）时
        // 探针会被吞成段落续行，整篇没空行的文档每一批都判不干净、反复并批（量到 600 多 ms 的长任务）。
        // <link> 能打断段落，而在浏览器里它不会顺手关掉没闭合的 <p>、也不触发格式标签重开，不影响 mark 的判断；
        // DOMPurify 默认会去掉它；万一没去掉，它只会紧挨在探针前面，那里删。
        const PROBE_ID = 'p' + Math.random().toString(36).slice(2, 12);
        const BATCH_PROBE = `<link data-mdr-probe-carrier="${PROBE_ID}">\n<mark data-mdr-probe="${PROBE_ID}">\n</mark>\n`;
        function takeBatchProbe(box) {
            const p = box.lastElementChild;
            const clean = !!p && p.tagName === 'MARK' && p.getAttribute('data-mdr-probe') === PROBE_ID;
            if (clean) {
                const carrier = p.previousElementSibling;
                if (carrier && carrier.getAttribute('data-mdr-probe-carrier') === PROBE_ID) carrier.remove();
                // 探针三行在输出里留下的换行：mark 前面那个（载体那一行的）、mark 后面那个
                const before = p.previousSibling, after = p.nextSibling;
                p.remove();
                if (before && before.nodeType === 3 && before.data.endsWith('\n')) { before.data = before.data.slice(0, -1); if (!before.data) before.remove(); }
                if (after && after.nodeType === 3 && after.data.startsWith('\n')) { after.data = after.data.slice(1); if (!after.data) after.remove(); }
            }
            return clean;
        }
        // restore = { pane, top }：渲染完要回到的滚动位置（从编辑页回到阅读页）。不等全部渲染完：
        // 每次让出之后看一眼，内容一长到够得着就跳过去，之后的内容都挂在下面、不会再把它挤走。
        // 渲染期间人自己滑过（userScrolledReadSince）就不替他跳了。只在让出之后看：那时浏览器刚排完版，读 scrollHeight 不用现排。
        // skipMermaid：渲染到页面外的容器里时先不画图（Mermaid 要量尺寸，得挂上页面再画），由调用方换上之后再画
        async function renderChunked({ pieces, defs, glue = new Set(), heads, lexer }, target, stale, restore, skipMermaid) {
            let restorePending = !!restore;
            const startedAt = performance.now();
            const tryRestore = (final) => {
                if (!restorePending) return;
                const pane = restore.pane;
                if (userScrolledReadSince(startedAt)) { restorePending = false; return; }   // 人自己滑过了，不替他跳
                if (final || pane.scrollHeight - pane.clientHeight >= restore.top) { setReadScrollTop(pane, restore.top); restorePending = false; }
            };
            const usedSlugs = new Set();
            let hasMermaid = false, sliceStart = performance.now();
            // 速度（毫秒/字）开头不知道：第一批只拼 4K 字左右，之后每批按刚量到的速度算；
            // 用指数滑动平均，一批特别快或特别慢（比如刚好碰上垃圾回收）不至于让下一批大小乱跳
            let msPerChar = BATCH_MS / (pieces.slice(0,20).some(s=>/[$]|\\[([]/.test(s)) ? 640 : 4096);
            target.textContent = '';
            // 清空后明确回到 0（经 setReadScrollTop，不算人滚）：不置 0 的话，第一批挂上去时浏览器会把旧位置夹到新内容的最大可滚距离，不一定是 0
            if (restore) setReadScrollTop(restore.pane, 0);
            // 还没取走的片一共多少字：开头算一次，取一片减一片（不在每次并批时从头加一遍）
            let restLen = 0, batches = 0, retries = 0, maxBatch = { ms: 0 }, yieldTotal = 0;
            // 解析和挂上页面分开：解析好的内容先攒在页面外（不触发排版），攒够已挂内容的一半才挂一次。
            // 原来每批都挂，每挂一次浏览器就要重排已有内容；设备慢 N 倍时批数多 N 倍、每次重排也久 N 倍，总时长按 N² 涨
            // （2026-11-01 限速实测：慢 8 倍时用时是原来的 34 倍）。按比例挂，再用 MAX_FLUSH_CHARS 封顶：挂载次数跟设备快慢无关，只跟文档长度有关。
            // 封顶之后次数随长度线性增长，文档特别大时重排总量仍会变大，不是严格线性；只在 2.5 MB 的真实文档上量过。
            // 人滑近已挂内容的末尾时立刻挂（nearEnd），不让人等；这条同时保证第一屏排满。
            const pane = restore ? restore.pane : (vRead.contains(target) ? vRead : null);
            let pendingNodes=0;let pending = document.createDocumentFragment(), pendingChars = 0, mountedChars = 0, flushes = 0, lastFlushAt = 0;
            const toc = target === readerContent && heads?.length && heads.length <= EARLY_TOC_MAX ? startEarlyToc(heads, lexer) : null;
            let readyTo = 0;   // 已经放进 pending 的是前几片
            const flush = () => {
                if (!pendingChars || stale()) return;
                const found = toc && [...pending.querySelectorAll('h1, h2, h3, h4')];
                target.appendChild(pending);
                if (!flushes) renderChunked.firstAt = performance.now();
                pendingNodes=0;flushes++; mountedChars += pendingChars; pendingChars = 0; lastFlushAt = performance.now();
                pending = document.createDocumentFragment();
                toc?.mounted(found, readyTo);
            };
            renderChunked.flushNow = flush;   // 点页内锚点时用：目标可能已经解析好、还没挂上页面
            const nearEnd = () => !!pane && pane.scrollHeight - pane.scrollTop - pane.clientHeight < pane.clientHeight * 3;
            const painted = () => lastFrameAt >= lastFlushAt;
            // 让出一次，返回用了多久；渲染作废了返回 -1。上一次挂的画完了才读 scrollHeight，不会当场强制排版。
            // 页面在后台时帧不来，解析照跑的话内容全攒着，切回来一次挂上去就是一个很长的卡顿，所以先停着（渲染到页面外的容器不用停）
            const breathe = async () => {
                const y0 = performance.now();
                await yieldToBrowser();
                while (!stale() && pane && document.hidden) await new Promise((r) => setTimeout(r, 250));
                if (stale()) { renderChunked.flushNow = null; return -1; }
                if (painted() && nearEnd()) flush();
                tryRestore(false);
                const used = performance.now() - y0;
                yieldTotal += used;
                sliceStart = performance.now();
                return used;
            };
            for (const p of pieces) restLen += p.length;
            for (let i = 0; i < pieces.length;) {
                const first = i === 0, glued = glue.has(i);
                // 每批有一笔跟字数无关的固定开销（DOMPurify 每次调用都要过一遍初始化），只按时间定批大小的话，设备越慢批越碎、
                // 这笔开销越大：限速 8 倍时 1809 批，DOMPurify 从 0.36 秒涨到 22.7 秒（2026-11-01 实测）。所以除第一批外不小于 MIN_BATCH_CHARS
                // 公式多的内容慢几十倍，下限再按 MAX_BATCH_MS 封顶，不让它把一批撑成长任务
                const want = Math.max(1, BATCH_MS / msPerChar, first ? 0 : Math.min(MIN_BATCH_CHARS, MAX_BATCH_MS / msPerChar));
                let text = pieces[i++];
                while (i < pieces.length && text.length + pieces[i].length <= want) text += pieces[i++];
                restLen -= text.length;
                const t0 = performance.now();
                let head, box, parsed = 0, yielded = 0, triedClose = false;
                for (;;) {
                    head = defsHeadFor(text, defs);
                    box = document.createElement('div');
                    // 除了第一批，前面都先垫一个占位 div（BATCH_SENTINEL）：DOMPurify 用浏览器的 HTML 解析器解析整段 HTML，
                    // 一段的开头处在「文档开头」状态——开头的 HTML 注释会被放到 <html> 外面、后面紧跟的换行被丢掉，
                    // <meta>、<link> 会被挪进 <head> 直接没了；同样的东西在整篇中间就是普通的正文内容。
                    // 垫上占位以后解析器一上来就在正文中间，跟整篇一次解析时一样（2026-10-30 对比测试查出的）。
                    // 一批开头的空行（空行块，本来什么都不输出）要去掉：不然垫在前面的占位 HTML 块会把它们吞进自己的输出、多出空白
                    const last = i >= pieces.length;
                    const md = (first ? head + text : BATCH_SENTINEL + head + text.replace(/^(?:[ \t]*\n)+/, '')) + (last ? '' : BATCH_PROBE);
                    box.innerHTML = marked.parse(md);
                    parsed += md.length;
                    if (!first) dropBatchSentinel(box);
                    if (last || takeBatchProbe(box)) break;
                    // 切口在没闭合的元素里：先尝试邻近闭合点，失败后至少再并进跟现在一样多的内容重来（翻倍，最坏总共多解析一倍左右）。
                    // 并进来以后会超过剩下的一半，就直接把剩下的全拿上，省得最后再白做一遍。
                    // 重来之前时间片用完了就先让出主线程（第二轮审查查出：原来翻倍重试全在一个任务里，中间不让出）。
                    // 已知局限：文档开头附近有一个一直没闭合的 <font>、<b>、<details>，从那里往后就只能一次做完，跟改之前一样卡。
                    retries++;
                    // 这一批已经有剩下的一半那么大：直接全拿上；否则翻倍
                    const before = text.length;
                    // 在折叠块等容器内部，先尝试邻近的结束标签。它只提示候选位置，
                    // 仍须经同一个浏览器探针确认；未命中继续倍增，避免反复扫描长文。
                    let close = i;
                    if (!triedClose) {
                        triedClose = true;
                        for (let k=i; k<Math.min(i+12,pieces.length); k++) {
                            if (/<\/[a-z][\w:-]*>[ \r\n\t]*$/i.test(pieces[k])) { close=k+1; break; }
                        }
                    }
                    if (close>i) while(i<close) text+=pieces[i++];
                    else if (before >= restLen / 2) while (i < pieces.length) text += pieces[i++];
                    else while (i < pieces.length && text.length < before * 2) text += pieces[i++];
                    restLen -= text.length - before;
                    // 跟正常路径一样，时间片用完了才让出（每让出一次浏览器就要重排一遍已经挂上去的内容，第三轮审查查出这里多让了）；
                    // 让出那段时间是浏览器在排版，不算这一批的解析，从测速里扣掉
                    if (performance.now() - sliceStart >= SLICE_MS) {
                        const used = await breathe();
                        if (used < 0) return false;
                        yielded += used;
                    }
                }
                if (glued) box.firstElementChild?.classList.add('para-cont');
                if (glue.has(i)) box.lastElementChild?.classList.add('para-open');
                decorateRendered(box, usedSlugs);
                if(mathSite){await typeset(box,stale);if(stale())return false}
                if (convertMermaid(box)) hasMermaid = true;
                pendingNodes+=box.getElementsByTagName('*').length;while (box.firstChild) pending.appendChild(box.firstChild);
                pendingChars += text.length;readingProgress(target,text.length);
                readyTo = i;
                if (toc?.wants(readyTo)) flush();   // 目录里点的那一节排好了，不等攒够
                // 上一次挂的还没画出来就不挂下一次：让出很快时几次挂载会叠进同一帧，变成一次大排版，单次上限等于没用（2026-11-02 时间线实测）
                // 数学排版、代码高亮会把几行文字展开成上千个元素。
                // 连续挂载前让上一批完成绘制，避免几批叠成一次长排版。
                if (pendingNodes >= 4400 && pane && !painted()) {
                    const y=performance.now();await nextPaint();if(stale())return false;
                    const wait=performance.now()-y;yieldTotal+=wait;yielded+=wait;
                }
                if (pendingNodes>=4400 || pendingChars >= Math.min(mountedChars / 2, MAX_FLUSH_CHARS) && painted()) flush();
                batches++;
                const batchMs = performance.now() - t0 - yielded;
                if (batchMs > maxBatch.ms) maxBatch = { ms: Math.round(batchMs), chars: parsed, text: text.length };
                // 补上的定义、并批重来那几遍都是真花掉的，按实际解析的字数算，测出来的速度才是真的
                msPerChar = 0.7 * msPerChar + 0.3 * ((performance.now() - t0 - yielded) / parsed);
                if (i < pieces.length && performance.now() - sliceStart >= SLICE_MS && (await breathe()) < 0) return false;
            }
            flush();
            renderChunked.flushNow = null;   // 用完放掉，不然一直拽着整篇的切片
            renderChunked.lastStats = { batches, flushes, retries, maxBatch, yieldMs: Math.round(yieldTotal), totalMs: Math.round(performance.now() - startedAt) };   // 给测试看：挂上去几批、重来了几次、最慢的一批
            if (hasMermaid && !skipMermaid && !stale()) await runMermaid(Array.from(target.querySelectorAll('.mermaid[data-source]')), stale);
            if (!stale()) tryRestore(true);
            return !stale();
        }

        // 一张一张画，某一张写错了只在它的位置显示提示，不影响别的图和后面的目录。
        // 原来整批 await mermaid.run 出错没接住：异常冒出去，阅读页的目录停在上一篇（P2-1）。
        async function runMermaid(nodes, isStale) {
            if(!await loadModule('vendor/mermaid/dist/mermaid.min.js',()=>typeof window.mermaid?.initialize==='function')){nodes.forEach(node=>showMermaidError(node,Error('图表模块未加载，再次打开会重试')));return}
            mermaid.initialize({ startOnLoad: false, theme: document.body.getAttribute('data-theme') === 'dark' ? 'dark' : 'default' });
            for (const node of nodes) {
                if (isStale && isStale()) return;
                try { await mermaid.run({ nodes: [node] }); }
                catch (err) { showMermaidError(node, err); }
            }
        }
        function showMermaidError(node, err) {
            node.removeAttribute('data-processed');
            node.textContent = '';
            const box = document.createElement('div'); box.className = 'mermaid-error';
            const msg = String((err && (err.message || err.str)) || err || '').split('\n').filter(Boolean)[0] || '';
            box.textContent = '图表语法有误' + (msg ? '：' + msg.slice(0, 160) : '');
            const pre = document.createElement('pre'); pre.textContent = node.dataset.source || '';
            box.appendChild(pre);
            node.appendChild(box);
            // Mermaid 出错时会在 body 末尾留下一个画着「Syntax error」的临时元素，清掉
            document.querySelectorAll('body > [id^="dmermaid"], body > [id^="mermaid-"]').forEach(el => el.remove());
        }

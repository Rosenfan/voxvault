export interface TinyAsrCatalogEntry {
  languages: string[];
  model: string;
  version: number;
}

export interface ResolvedModelPack {
  id: string;
  fileName: string;       // unpacked filename, e.g. 'zh.tzf' or 'silero_vad.onnx'
  gzFileName: string;     // compressed filename on HF, e.g. 'zh.tzf.gz'
  relativePath: string;   // 'models/zh.tzf.gz'
  version: number;
  languages: string[];
  isHelper: boolean;
  approxSizeMb: number;
  titleZh: string;
}

export const TINYASR_LIB_VERSION = 10;

// Official TelegramMessenger/TinyASR models.json snapshot (v10)
export const OFFICIAL_MODELS_CATALOG: TinyAsrCatalogEntry[] = [
  { languages: ['tinylid'], model: 'https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models/tinylid.bin.gz', version: 10 },
  { languages: ['tinypar'], model: 'https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models/tinypar.tpar.gz', version: 10 },
  { languages: ['silero-vad'], model: 'https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models/silero_vad.onnx.gz', version: 10 },

  { languages: ['zh-Hans', 'zh-Hant'], model: 'https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models/zh.tzf.gz', version: 10 },
  { languages: ['en', 'ru', 'uk'], model: 'https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models/en-ru-uk.tzf.gz', version: 10 },
  { languages: ['ja', 'ja-Hira', 'ja-Kana'], model: 'https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models/ja.tzf.gz', version: 10 },
  { languages: ['yue'], model: 'https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models/yue.tzf.gz', version: 10 },
  { languages: ['ko'], model: 'https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models/ko.tzf.gz', version: 10 },
  { languages: ['fr', 'de'], model: 'https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models/fr-de.tzf.gz', version: 10 },
  { languages: ['es', 'it', 'pt'], model: 'https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models/en-es-it-pt.tzf.gz', version: 10 },
  { languages: ['pl', 'cs', 'sk'], model: 'https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models/pl-cs-sk.tzf.gz', version: 10 },
  { languages: ['nl', 'sv', 'no-Bokmål', 'no-Nynorsk', 'da', 'is', 'af'], model: 'https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models/nl-sv-no-da-is-af.tzf.gz', version: 10 },
  { languages: ['ro', 'sq'], model: 'https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models/ro-sq.tzf.gz', version: 10 },
  { languages: ['hu', 'fi', 'et'], model: 'https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models/hu-fi-et.tzf.gz', version: 10 },
  { languages: ['el'], model: 'https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models/el.tzf.gz', version: 10 },
  { languages: ['bg', 'sr', 'sr-Latn', 'hr', 'bs', 'sl', 'mk'], model: 'https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models/bg-sr-hr-bs-sl-mk.tzf.gz', version: 10 },
  { languages: ['be'], model: 'https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models/be.tzf.gz', version: 10 },
  { languages: ['lt', 'lv'], model: 'https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models/lt-lv.tzf.gz', version: 10 },
  { languages: ['hi', 'hi-Deva', 'mr', 'mr-Deva', 'ur'], model: 'https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models/hi-mr-ur.tzf.gz', version: 10 },
  { languages: ['bn'], model: 'https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models/bn.tzf.gz', version: 10 },
  { languages: ['gu', 'pa', 'si', 'or', 'as'], model: 'https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models/gu-bn-pa-si-or-as.tzf.gz', version: 10 },
  { languages: ['ta', 'te', 'kn', 'ml'], model: 'https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models/ta-te-kn-ml.tzf.gz', version: 10 },
  { languages: ['ar', 'ar-EG', 'ar-Levantine', 'ar-Gulf', 'ar-IQ', 'ar-MA', 'ar-DZ', 'ar-TN', 'ar-LY', 'ar-SD', 'ar-YE', 'ar-MR'], model: 'https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models/ar.tzf.gz', version: 10 },
  { languages: ['fa'], model: 'https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models/fa.tzf.gz', version: 10 },
  { languages: ['am'], model: 'https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models/am.tzf.gz', version: 10 },
  { languages: ['ku-Kurmanji', 'ku-Sorani'], model: 'https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models/ku.tzf.gz', version: 10 },
  { languages: ['he'], model: 'https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models/he.tzf.gz', version: 10 },
  { languages: ['id', 'ms'], model: 'https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models/id-ms.tzf.gz', version: 10 },
  { languages: ['vi'], model: 'https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models/vi.tzf.gz', version: 10 },
  { languages: ['th', 'lo'], model: 'https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models/th-lo.tzf.gz', version: 10 },
  { languages: ['my'], model: 'https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models/my.tzf.gz', version: 10 },
  { languages: ['km'], model: 'https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models/en-km.tzf.gz', version: 10 },
  { languages: ['tr', 'az'], model: 'https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models/tr-az.tzf.gz', version: 10 },
  { languages: ['uz-Latn', 'uz-Latin-Russian', 'uz-Cyrl'], model: 'https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models/uz.tzf.gz', version: 10 },
  { languages: ['kk', 'ky'], model: 'https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models/kk-ky.tzf.gz', version: 10 },
  { languages: ['tg'], model: 'https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models/tg.tzf.gz', version: 10 },
  { languages: ['tk'], model: 'https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models/tk.tzf.gz', version: 10 },
  { languages: ['mn'], model: 'https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models/mn.tzf.gz', version: 10 },
  { languages: ['tt', 'ba'], model: 'https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models/tt-ba.tzf.gz', version: 10 },
  { languages: ['ka', 'hy'], model: 'https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models/ka-hy.tzf.gz', version: 10 },
];

const HELPER_CODES = new Set(['silero-vad', 'tinylid', 'tinypar']);

const APPROX_MB: Record<string, number> = {
  'silero_vad.onnx': 1.8,
  'tinylid.bin': 3.7,
  'tinypar.tpar': 0.7,
  'zh.tzf': 37.2,
  'en-ru-uk.tzf': 33.4,
  'ja.tzf': 37.0,
  'yue.tzf': 37.9,
  'ko.tzf': 36.0,
  'fr-de.tzf': 32.3,
  'en-es-it-pt.tzf': 32.2,
  'vi.tzf': 35.1,
  'ar.tzf': 31.3,
};

export const LANGUAGE_LABELS_ZH: Record<string, string> = {
  'zh-Hans': '简体中文 (Mandarin Simplified)',
  'zh-Hant': '繁體中文 (Mandarin Traditional)',
  yue: '粤语 (廣東話 / Cantonese)',
  en: '英语 (English)',
  ja: '日语 (日本語 - 标准)',
  'ja-Hira': '日语 (平假名 Hiragana)',
  'ja-Kana': '日语 (片假名 Katakana)',
  ko: '韩语 (한국어)',
  fr: '法语 (Français)',
  de: '德语 (Deutsch)',
  es: '西班牙语 (Español)',
  it: '意大利语 (Italiano)',
  pt: '葡萄牙语 (Português)',
  ru: '俄语 (Русский)',
  uk: '乌克兰语 (Українська)',
  vi: '越南语 (Tiếng Việt)',
  th: '泰语 (ไทย)',
  lo: '老挝语 (ລາວ)',
  id: '印尼语 (Bahasa Indonesia)',
  ms: '马来语 (Bahasa Melayu)',
  my: '缅甸语 (မြန်မာ)',
  km: '高棉语 (ខ្មែរ)',
  ar: '阿拉伯语 (标准 Modern Standard)',
  'ar-EG': '阿拉伯语 (埃及 Egypt)',
  'ar-Levantine': '阿拉伯语 (黎凡特 Levantine)',
  'ar-Gulf': '阿拉伯语 (海湾 Gulf)',
  'ar-IQ': '阿拉伯语 (伊拉克 Iraq)',
  'ar-MA': '阿拉伯语 (摩洛哥 Morocco)',
  'ar-DZ': '阿拉伯语 (阿尔及利亚 Algeria)',
  'ar-TN': '阿拉伯语 (突尼斯 Tunisia)',
  'ar-LY': '阿拉伯语 (利比亚 Libya)',
  'ar-SD': '阿拉伯语 (苏丹 Sudan)',
  'ar-YE': '阿拉伯语 (也门 Yemen)',
  'ar-MR': '阿拉伯语 (毛里塔尼亚 Mauritania)',
  fa: '波斯语 (فارسی)',
  he: '希伯来语 (עברית)',
  tr: '土耳其语 (Türkçe)',
  az: '阿塞拜疆语 (Azərbaycan)',
  hi: '印地语 (हिन्दी - 含英文混排)',
  'hi-Deva': '印地语 (纯天城文 Devanagari)',
  mr: '马拉地语 (मराठी - 含英文混排)',
  'mr-Deva': '马拉地语 (纯天城文 Devanagari)',
  ur: '乌尔都语 (اردو)',
  bn: '孟加拉语 (বাংলা)',
  gu: '古吉拉特语 (ગુજરાતી)',
  pa: '旁遮普语 (ਪੰਜਾਬੀ)',
  si: '僧伽罗语 (සිංහල)',
  or: '奥里亚语 (ଓଡ଼ିଆ)',
  as: '阿萨姆语 (অসমীয়া)',
  ta: '泰米尔语 (தமிழ்)',
  te: '泰卢固语 (తెలుగు)',
  kn: '卡纳达语 (ಕನ್ನಡ)',
  ml: '马拉雅拉姆语 (മലയാളം)',
  nl: '荷兰语 (Nederlands)',
  sv: '瑞典语 (Svenska)',
  'no-Bokmål': '挪威语 (书面语 Bokmål)',
  'no-Nynorsk': '挪威语 (新挪威语 Nynorsk)',
  da: '丹麦语 (Dansk)',
  is: '冰岛语 (Íslenska)',
  af: '南非荷兰语 (Afrikaans)',
  pl: '波兰语 (Polski)',
  cs: '捷克语 (Čeština)',
  sk: '斯洛伐克语 (Slovenčina)',
  ro: '罗马尼亚语 (Română)',
  sq: '阿尔巴尼亚语 (Shqip)',
  hu: '匈牙利语 (Magyar)',
  fi: '芬兰语 (Suomi)',
  et: '爱沙尼亚语 (Eesti)',
  el: '希腊语 (Ελληνικά)',
  bg: '保加利亚语 (Български)',
  sr: '塞尔维亚语 (西里尔文 Српски)',
  'sr-Latn': '塞尔维亚语 (拉丁文 Srpski)',
  hr: '克罗地亚语 (Hrvatski)',
  bs: '波斯尼亚语 (Bosanski)',
  sl: '斯洛文尼亚语 (Slovenščina)',
  mk: '马其顿语 (Македонски)',
  be: '白俄罗斯语 (Беларуская)',
  lt: '立陶宛语 (Lietuvių)',
  lv: '拉脱维亚语 (Latviešu)',
  'uz-Latn': '乌兹别克语 (拉丁文 Oʻzbekcha)',
  'uz-Latin-Russian': '乌兹别克语 (拉丁+俄语混排)',
  'uz-Cyrl': '乌兹别克语 (西里尔文 Ўзбекча)',
  kk: '哈萨克语 (Қазақша)',
  ky: '吉尔吉斯语 (Кыргызча)',
  tg: '塔吉克语 (Тоҷикӣ)',
  tk: '土库曼语 (Türkmençe)',
  mn: '蒙古语 (Монгол)',
  tt: '鞑靼语 (Татарча)',
  ba: '巴什基尔语 (Башҡортса)',
  ka: '格鲁吉亚语 (ქართული)',
  hy: '亚美尼亚语 (Հայերեն)',
  'ku-Kurmanji': '库尔德语 (北库尔德语 Kurmanji)',
  'ku-Sorani': '库尔德语 (中库尔德语 Sorani)',
  am: '阿姆哈拉语 (አማርኛ)',
};

export function normalizeLangCode(code: string): string {
  return code.trim().replace(/_/g, '-').toLowerCase();
}

export function getLanguageLabel(code: string): string {
  if (LANGUAGE_LABELS_ZH[code]) return LANGUAGE_LABELS_ZH[code];
  const norm = normalizeLangCode(code);
  const hit = Object.entries(LANGUAGE_LABELS_ZH).find(([k]) => normalizeLangCode(k) === norm);
  return hit ? hit[1] : code;
}

/**
 * Official INTEGRATION.md version resolution rule:
 * For each code, select the entry with highest version <= libVersion; first entry wins ties.
 */
export function resolveCatalogByCode(
  entries: TinyAsrCatalogEntry[] = OFFICIAL_MODELS_CATALOG,
  libVersion: number = TINYASR_LIB_VERSION,
): Map<string, TinyAsrCatalogEntry> {
  const best = new Map<string, TinyAsrCatalogEntry>();
  for (const entry of entries) {
    if (entry.version > libVersion) continue;
    for (const code of entry.languages) {
      const key = normalizeLangCode(code);
      const prev = best.get(key);
      if (!prev || entry.version > prev.version) {
        best.set(key, entry);
      }
    }
  }
  return best;
}

export function extractModelFileNames(modelUrl: string): {
  fileName: string;
  gzFileName: string;
  relativePath: string;
} {
  const idx = modelUrl.indexOf('models/');
  const relativePath = idx >= 0 ? modelUrl.slice(idx) : `models/${modelUrl.split('/').pop() ?? ''}`;
  const gzFileName = relativePath.split('/').pop() ?? '';
  const fileName = gzFileName.endsWith('.gz') ? gzFileName.slice(0, -3) : gzFileName;
  return { fileName, gzFileName, relativePath };
}

export function buildResolvedModelPacks(
  entries: TinyAsrCatalogEntry[] = OFFICIAL_MODELS_CATALOG,
  libVersion: number = TINYASR_LIB_VERSION,
): ResolvedModelPack[] {
  const byCode = resolveCatalogByCode(entries, libVersion);
  const packMap = new Map<string, ResolvedModelPack>();

  for (const entry of entries) {
    if (entry.version > libVersion) continue;
    const activeLangs = entry.languages.filter((code) => byCode.get(normalizeLangCode(code)) === entry);
    if (activeLangs.length === 0) continue;

    const { fileName, gzFileName, relativePath } = extractModelFileNames(entry.model);
    if (packMap.has(fileName)) continue;

    const isHelper = activeLangs.every((c) => HELPER_CODES.has(normalizeLangCode(c)));
    let titleZh: string;
    if (fileName === 'silero_vad.onnx') {
      titleZh = 'Silero VAD 语音活动检测（必选基础组件）';
    } else if (fileName === 'tinylid.bin') {
      titleZh = 'TinyLID 78语种自动检测模型（3.7 MiB）';
    } else if (fileName === 'tinypar.tpar') {
      titleZh = 'TinyPar 长文本自动分段标点模型（0.7 MiB，推荐）';
    } else {
      const sampleNames = activeLangs
        .slice(0, 3)
        .map((c) => getLanguageLabel(c).split(' (')[0]);
      titleZh = activeLangs.length > 3
        ? `${sampleNames.join(' / ')} 等 ${activeLangs.length} 语种包`
        : `${sampleNames.join(' / ')} 语音包`;
    }

    packMap.set(fileName, {
      id: fileName,
      fileName,
      gzFileName,
      relativePath,
      version: entry.version,
      languages: activeLangs,
      isHelper,
      approxSizeMb: APPROX_MB[fileName] ?? 35.0,
      titleZh,
    });
  }

  return Array.from(packMap.values());
}

const TINYLID_ALIASES: Record<string, string> = {
  zh: 'zh-Hans',
  nn: 'no-Nynorsk',
  no: 'no-Bokmål',
  kmr: 'ku-Kurmanji',
  ckb: 'ku-Sorani',
  ku: 'ku-Kurmanji',
  uz: 'uz-Latn',
};

/**
 * Maps a tinylid predicted ISO code (e.g. 'zh', 'en', 'ja') or user language code
 * to the resolved model pack and exact TinyASR language code.
 */
export function resolvePackForLanguage(
  rawLangCode: string,
  preferredChineseVariant: 'zh-Hans' | 'zh-Hant' = 'zh-Hans',
  packs: ResolvedModelPack[] = buildResolvedModelPacks(),
): { pack: ResolvedModelPack; exactCode: string } | null {
  let target = rawLangCode.trim();
  if (normalizeLangCode(target) === 'zh') {
    target = preferredChineseVariant;
  } else if (TINYLID_ALIASES[normalizeLangCode(target)]) {
    target = TINYLID_ALIASES[normalizeLangCode(target)];
  }
  const normTarget = normalizeLangCode(target);

  for (const pack of packs) {
    if (pack.isHelper) continue;
    const exact = pack.languages.find((l) => normalizeLangCode(l) === normTarget);
    if (exact) return { pack, exactCode: exact };
  }

  const base = normTarget.split('-')[0];
  for (const pack of packs) {
    if (pack.isHelper) continue;
    const variant = pack.languages.find((l) => normalizeLangCode(l).split('-')[0] === base);
    if (variant) return { pack, exactCode: variant };
  }

  return null;
}

export function listAllSupportedLanguages(
  packs: ResolvedModelPack[] = buildResolvedModelPacks(),
): Array<{ code: string; label: string; packFileName: string }> {
  const result: Array<{ code: string; label: string; packFileName: string }> = [];
  for (const pack of packs) {
    if (pack.isHelper) continue;
    for (const code of pack.languages) {
      result.push({
        code,
        label: getLanguageLabel(code),
        packFileName: pack.fileName,
      });
    }
  }
  return result;
}

import { describe, expect, it } from 'vitest';
import {
  buildResolvedModelPacks,
  listAllSupportedLanguages,
  OFFICIAL_MODELS_CATALOG,
  resolveCatalogByCode,
  resolvePackForLanguage,
  TINYASR_LIB_VERSION,
  TinyAsrCatalogEntry,
} from '../src/core/languages';

describe('TinyASR models.json version resolver & 75+ language mapping', () => {
  it('resolves all official v10 packs including 3 helpers and 37 speech packs', () => {
    const packs = buildResolvedModelPacks(OFFICIAL_MODELS_CATALOG, TINYASR_LIB_VERSION);
    expect(packs.length).toBe(40);

    const helpers = packs.filter((p) => p.isHelper).map((p) => p.fileName);
    expect(helpers).toEqual(expect.arrayContaining(['silero_vad.onnx', 'tinylid.bin', 'tinypar.tpar']));

    const allLangs = listAllSupportedLanguages(packs);
    // TinyASR covers 75+ language & script variant codes
    expect(allLangs.length).toBeGreaterThanOrEqual(75);
  });

  it('strictly enforces INTEGRATION.md version <= libVersion rule per language code', () => {
    const customCatalog: TinyAsrCatalogEntry[] = [
      { languages: ['en', 'ru', 'uk'], model: 'https://example.com/models/en-ru-uk-v10.tzf.gz', version: 10 },
      { languages: ['uk'], model: 'https://example.com/models/uk-v11.tzf.gz', version: 11 },
      { languages: ['zh-Hans'], model: 'https://example.com/models/zh-v9.tzf.gz', version: 9 },
      { languages: ['zh-Hans'], model: 'https://example.com/models/zh-v10.tzf.gz', version: 10 },
    ];

    const resolvedV10 = resolveCatalogByCode(customCatalog, 10);
    expect(resolvedV10.get('uk')?.model).toContain('en-ru-uk-v10.tzf.gz');
    expect(resolvedV10.get('zh-hans')?.model).toContain('zh-v10.tzf.gz');

    const resolvedV11 = resolveCatalogByCode(customCatalog, 11);
    expect(resolvedV11.get('en')?.model).toContain('en-ru-uk-v10.tzf.gz');
    expect(resolvedV11.get('uk')?.model).toContain('uk-v11.tzf.gz');
  });

  it('maps tinylid zh code to preferred Simplified or Traditional Chinese variant', () => {
    const hans = resolvePackForLanguage('zh', 'zh-Hans');
    expect(hans?.pack.fileName).toBe('zh.tzf');
    expect(hans?.exactCode).toBe('zh-Hans');

    const hant = resolvePackForLanguage('zh', 'zh-Hant');
    expect(hant?.pack.fileName).toBe('zh.tzf');
    expect(hant?.exactCode).toBe('zh-Hant');
  });
});

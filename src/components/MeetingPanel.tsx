import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  ClipboardCopy,
  Download,
  Loader2,
  Settings,
  Sparkles,
  Square,
} from 'lucide-react';
import type { PublicAppSettings } from '../../electron/services/settingsStore';
import type { ContextBiasConfig } from '../engines/types';
import { buildMeetingPromptPayload } from '../core/meetingPrompt';

interface Props {
  transcriptText: string;
  fileName?: string;
  durationSec?: number;
  languageLabel?: string;
  contextBias?: ContextBiasConfig;
  settings: PublicAppSettings;
  onOpenSettings: () => void;
}

export const MeetingPanel: React.FC<Props> = ({
  transcriptText,
  fileName,
  durationSec,
  languageLabel,
  contextBias,
  settings,
  onOpenSettings,
}) => {
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [copiedSummary, setCopiedSummary] = useState(false);
  const [showPromptPreview, setShowPromptPreview] = useState(false);

  const [summaryJobId, setSummaryJobId] = useState<string | null>(null);
  const [summaryMarkdown, setSummaryMarkdown] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const assembledPrompt = useMemo(() => {
    if (!transcriptText.trim()) return '';
    return buildMeetingPromptPayload({
      template: settings.meetingPromptTemplate,
      transcriptText,
      fileName,
      durationSec,
      languageLabel,
      contextBias,
    });
  }, [settings.meetingPromptTemplate, transcriptText, fileName, durationSec, languageLabel, contextBias]);

  const isLocalOllamaUrl = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/i.test(settings.llmBaseUrl.trim());
  const llmConfigured = Boolean(settings.llmBaseUrl.trim() && settings.llmModel.trim() && (settings.hasLlmApiKey || isLocalOllamaUrl));

  useEffect(() => {
    const unsub = window.voxvault.onSummaryDelta((payload) => {
      if (payload.jobId === summaryJobId) {
        setSummaryMarkdown((prev) => prev + payload.delta);
      }
    });
    return unsub;
  }, [summaryJobId]);

  const handleCopyPromptInput = async () => {
    if (!assembledPrompt) return;
    await navigator.clipboard.writeText(assembledPrompt);
    setCopiedPrompt(true);
    setTimeout(() => setCopiedPrompt(false), 2600);
  };

  const handleGenerateAiSummary = async () => {
    if (!assembledPrompt) return;
    setErrorMsg('');
    setSummaryMarkdown('');
    const jobId = `sum-${Date.now()}`;
    setSummaryJobId(jobId);
    try {
      const finalMd = await window.voxvault.streamMeetingSummary(jobId, assembledPrompt);
      if (finalMd) setSummaryMarkdown(finalMd);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setSummaryJobId(null);
    }
  };

  const handleCopySummary = async () => {
    if (!summaryMarkdown) return;
    await navigator.clipboard.writeText(summaryMarkdown);
    setCopiedSummary(true);
    setTimeout(() => setCopiedSummary(false), 2000);
  };

  const handleSaveSummaryMd = async () => {
    if (!summaryMarkdown) return;
    const stem = fileName ? fileName.replace(/\.[^.]+$/, '') : 'meeting';
    await window.voxvault.saveFileDialog({
      defaultName: `${stem}_会议纪要.md`,
      content: summaryMarkdown,
      filters: [{ name: 'Markdown 文档', extensions: ['md'] }],
    });
  };

  return (
    <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-slate-100 flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-amber-400" />
            会议纪要预处理工作流
          </h3>
          <p className="text-xs text-slate-400 mt-0.5">
            一键拼接「同音字自动纠错 + 核心结论 + 待办负责人表格」提示词，直接喂给任意大模型。
          </p>
        </div>
      </div>

      {/* Core Action: Copy with Prompt (100% Offline, Always Ready) */}
      <div className="flex flex-col gap-2.5">
        <button
          onClick={handleCopyPromptInput}
          disabled={!transcriptText.trim()}
          className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-indigo-600 to-violet-600 px-4 py-3 text-sm font-semibold text-white shadow-lg shadow-indigo-600/20 hover:from-indigo-500 hover:to-violet-500 disabled:opacity-40 transition cursor-pointer"
        >
          {copiedPrompt ? (
            <>
              <Check className="w-4 h-4 text-emerald-300" />
              已复制「结构化纪要 Prompt + 逐字稿」到剪贴板！
            </>
          ) : (
            <>
              <ClipboardCopy className="w-4 h-4" />
              复制为 AI 会议纪要输入
            </>
          )}
        </button>

        {transcriptText.trim() && (
          <button
            onClick={() => setShowPromptPreview((v) => !v)}
            className="inline-flex items-center justify-center gap-1 text-xs text-slate-400 hover:text-slate-200 cursor-pointer"
          >
            {showPromptPreview ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            {showPromptPreview ? '收起 Prompt 预览' : '预览即将复制的结构化 Prompt 全文'}
          </button>
        )}
      </div>

      {showPromptPreview && assembledPrompt && (
        <pre className="max-h-52 overflow-y-auto rounded-xl border border-slate-800 bg-slate-950 p-3 text-xs text-slate-300 whitespace-pre-wrap font-mono leading-relaxed">
          {assembledPrompt}
        </pre>
      )}

      {/* Optional Direct AI Summary Connection */}
      <div className="border-t border-slate-800/80 pt-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-slate-300">可选：直连大模型一键生成纪要</span>
          <button
            onClick={onOpenSettings}
            className="inline-flex items-center gap-1 text-xs text-indigo-400 hover:text-indigo-300 cursor-pointer"
          >
            <Settings className="w-3.5 h-3.5" />
            {llmConfigured ? `当前模型: ${settings.llmModel}` : '配置 API / 本地 Ollama'}
          </button>
        </div>

        {!llmConfigured ? (
          <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3 text-xs text-slate-400">
            当前处于 <span className="text-emerald-400 font-medium">100% 纯离线零外联状态</span>。如需在客户端内直接生成纪要，可在设置页填入本地 Ollama 或 OpenAI 兼容 API（密钥经系统级 safeStorage 加密保存）。
          </div>
        ) : (
          <div className="flex items-center gap-2">
            {summaryJobId ? (
              <button
                onClick={() => window.voxvault.cancelLlmJob(summaryJobId)}
                className="w-full inline-flex items-center justify-center gap-2 rounded-xl border border-rose-500/40 bg-rose-500/15 px-4 py-2 text-xs font-medium text-rose-300 hover:bg-rose-500/25 cursor-pointer"
              >
                <Square className="w-3.5 h-3.5" />
                停止生成
              </button>
            ) : (
              <button
                onClick={handleGenerateAiSummary}
                disabled={!transcriptText.trim()}
                className="w-full inline-flex items-center justify-center gap-2 rounded-xl border border-amber-500/40 bg-amber-500/15 px-4 py-2.5 text-xs font-medium text-amber-200 hover:bg-amber-500/25 disabled:opacity-40 cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5 text-amber-400" />
                一键直连生成 Markdown 会议纪要
              </button>
            )}
          </div>
        )}

        {errorMsg && (
          <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-300">
            {errorMsg}
          </div>
        )}

        {(summaryMarkdown || summaryJobId) && (
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-emerald-400 flex items-center gap-1.5">
                {summaryJobId && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {summaryJobId ? '正在流式生成会议纪要...' : 'AI 会议纪要生成结果'}
              </span>
              {!summaryJobId && summaryMarkdown && (
                <div className="flex items-center gap-2">
                  <button
                    onClick={handleCopySummary}
                    className="rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs text-slate-200 hover:bg-slate-700 cursor-pointer"
                  >
                    {copiedSummary ? '已复制' : '复制纪要'}
                  </button>
                  <button
                    onClick={handleSaveSummaryMd}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs text-slate-200 hover:bg-slate-700 cursor-pointer"
                  >
                    <Download className="w-3 h-3" />
                    导出 .MD
                  </button>
                </div>
              )}
            </div>
            <div className="max-h-96 overflow-y-auto rounded-xl border border-slate-800 bg-slate-950 p-4 text-xs text-slate-200 whitespace-pre-wrap leading-relaxed">
              {summaryMarkdown}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

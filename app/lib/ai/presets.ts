// Provider presets shown in Settings > Add provider. Limits are the free-tier figures checked in Dec 2026;
// providers change them, so every value can be edited per provider.

export interface ProviderPreset {
  id: string;
  label: string;
  kind: "anthropic" | "openai";
  baseUrl: string;
  defaultModel: string;
  models: string[];
  rpm: number;
  rpd: number;
  tpd: number;
  isPaid: boolean;
  inputPricePerM: number;
  outputPricePerM: number;
  note: string;
  keyUrl: string;
}

export const PRESETS: ProviderPreset[] = [
  {
    id: "gemini", label: "Google Gemini", kind: "openai",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    defaultModel: "gemini-2.5-flash", models: ["gemini-2.5-flash", "gemini-2.5-flash-lite"],
    rpm: 10, rpd: 250, tpd: 0, isPaid: false, inputPricePerM: 0, outputPricePerM: 0,
    note: "Free tier. Google may use free-tier prompts to improve its products.",
    keyUrl: "https://aistudio.google.com/apikey",
  },
  {
    id: "groq", label: "Groq", kind: "openai", baseUrl: "https://api.groq.com/openai/v1",
    defaultModel: "openai/gpt-oss-120b", models: ["openai/gpt-oss-120b", "llama-3.3-70b-versatile", "llama-3.1-8b-instant"],
    rpm: 30, rpd: 1000, tpd: 200000, isPaid: false, inputPricePerM: 0, outputPricePerM: 0,
    note: "Free tier with daily request and token limits.",
    keyUrl: "https://console.groq.com/keys",
  },
  {
    id: "openrouter", label: "OpenRouter (free models)", kind: "openai", baseUrl: "https://openrouter.ai/api/v1",
    defaultModel: "meta-llama/llama-3.3-70b-instruct:free", models: ["meta-llama/llama-3.3-70b-instruct:free", "deepseek/deepseek-chat-v3-0324:free"],
    rpm: 20, rpd: 50, tpd: 0, isPaid: false, inputPricePerM: 0, outputPricePerM: 0,
    note: ":free models: 50 requests a day, or 1,000 a day after a one-off $10 credit purchase.",
    keyUrl: "https://openrouter.ai/keys",
  },
  {
    id: "xai", label: "xAI Grok", kind: "openai", baseUrl: "https://api.x.ai/v1",
    defaultModel: "grok-4-fast", models: ["grok-4-fast", "grok-4"],
    rpm: 60, rpd: 10000, tpd: 0, isPaid: true, inputPricePerM: 0.2, outputPricePerM: 0.5,
    note: "Paid. Counts against the monthly paid budget. Check prices on x.ai.",
    keyUrl: "https://console.x.ai",
  },
  {
    id: "anthropic", label: "Anthropic Claude", kind: "anthropic", baseUrl: "https://api.anthropic.com",
    defaultModel: "claude-haiku-5-5", models: ["claude-haiku-5-5", "claude-sonnet-5-5", "claude-opus-5-5"],
    rpm: 50, rpd: 100000, tpd: 0, isPaid: true, inputPricePerM: 0.1, outputPricePerM: 0.5,
    note: "Paid. Haiku 5.5 costs about $0.10 / $0.50 per million tokens.",
    keyUrl: "https://console.anthropic.com/settings/keys",
  },
  {
    id: "openai", label: "OpenAI", kind: "openai", baseUrl: "https://api.openai.com/v1",
    defaultModel: "gpt-5-mini", models: ["gpt-5-mini", "gpt-5-nano"],
    rpm: 60, rpd: 10000, tpd: 0, isPaid: true, inputPricePerM: 0.25, outputPricePerM: 2,
    note: "Paid. Check prices on openai.com.",
    keyUrl: "https://platform.openai.com/api-keys",
  },
  {
    id: "custom", label: "Other (OpenAI-compatible)", kind: "openai", baseUrl: "",
    defaultModel: "", models: [], rpm: 10, rpd: 500, tpd: 0, isPaid: false, inputPricePerM: 0, outputPricePerM: 0,
    note: "Any service with an OpenAI-style /chat/completions endpoint.",
    keyUrl: "",
  },
];

export function getPreset(id: string): ProviderPreset {
  return PRESETS.find((p) => p.id === id) || PRESETS[PRESETS.length - 1];
}

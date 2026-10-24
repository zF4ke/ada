import claude from './brands/claude-color.svg';
import qwen from './brands/qwen-color.svg';
import zai from './brands/zai.svg';
import deepseek from './brands/deepseek-color.svg';
import antgroup from './brands/antgroup-color.svg';
import mimo from './brands/xiaomimimo.svg';
import openrouter from './brands/openrouter.svg';
import meta from './brands/meta-color.svg';
import opencode from './brands/opencode.svg';
import openai from './brands/openai.svg';
import nvidia from './brands/nvidia-color.svg';
import google from './brands/google-color.svg';
import discord from './brands/discord.svg';
import { Icon } from './components.tsx';
import './brand-icon.css';

const brands = {
  google: { image: google, label: 'Google', monochrome: false },
  discord: { image: discord, label: 'Discord', monochrome: false },
  anthropic: { image: claude, label: 'Claude', monochrome: false },
  qwen: { image: qwen, label: 'Qwen', monochrome: false },
  'z-ai': { image: zai, label: 'Z.ai', monochrome: true },
  deepseek: { image: deepseek, label: 'DeepSeek', monochrome: false },
  inclusionai: { image: antgroup, label: 'inclusionAI / Ant Group', monochrome: false },
  xiaomi: { image: mimo, label: 'Xiaomi MiMo', monochrome: true },
  openrouter: { image: openrouter, label: 'OpenRouter', monochrome: true },
  meta: { image: meta, label: 'Meta', monochrome: false },
  opencode: { image: opencode, label: 'OpenCode Zen', monochrome: true },
  openai: { image: openai, label: 'OpenAI', monochrome: true },
  nvidia: { image: nvidia, label: 'NVIDIA', monochrome: false },
} as const;
type Brand = keyof typeof brands;
function knownBrand(value: string): value is Brand { return Object.hasOwn(brands, value); }

/** Identity only. Routing, capabilities, and prices never depend on this map. */
export function BrandIcon({ brand, compact = false }: { brand: string; compact?: boolean }) {
  const mark = knownBrand(brand) ? brands[brand] : undefined;
  return <span className={`brand-icon ${compact ? 'brand-icon-compact' : ''}`} title={mark?.label ?? 'Model'} aria-hidden="true">
    {mark ? <img className={mark.monochrome ? 'brand-monochrome' : undefined} src={mark.image} alt="" draggable={false} /> : <Icon name="model" />}
  </span>;
}

export function ModelBrandIcon({ model, compact = false }: { model: string; compact?: boolean }) {
  return <BrandIcon brand={model.startsWith('codex/') ? 'openai' : model.startsWith('muse-spark-') ? 'meta' : model.split('/')[0] ?? ''} compact={compact} />;
}

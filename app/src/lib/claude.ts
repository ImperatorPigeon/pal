// «В Claude» без API: собираем текст по шаблону и отдаём в системное меню «поделиться».
// В меню выбираешь приложение Claude — оно принимает текст как новое сообщение.
import { Share } from 'react-native';
import { listWords } from '../data/dictionary';
import { displayText } from '../data/recordings';
import { getSettings } from '../data/settings';
import type { Recording } from '../data/types';
import { clock, longDate } from './format';

async function fillTemplate(template: string): Promise<string> {
  const settings = await getSettings();
  const words = settings.dictionaryInPrompt ? (await listWords()).map((w) => w.word) : [];
  if (words.length) return template.replaceAll('{словарик}', words.join(', '));
  // словарика нет — убираем «(словарик: …)» целиком, а одиночную метку просто стираем
  return template.replace(/\s*\(словарик:\s*\{словарик\}\)/g, '').replaceAll('{словарик}', '');
}

export async function buildSummaryText(rec: Recording): Promise<string> {
  const settings = await getSettings();
  const head = await fillTemplate(settings.templateSummary);
  const when = `${longDate(rec.createdAt)}, ${clock(rec.createdAt)}`;
  return `${head}\n\n[${when}]\n${displayText(rec)}`;
}

export async function buildReflectionText(recs: Recording[]): Promise<string> {
  const settings = await getSettings();
  const head = await fillTemplate(settings.templateReflection);
  const body = [...recs]
    .sort((a, b) => a.createdAt - b.createdAt)
    .map((r) => `[${longDate(r.createdAt)}, ${clock(r.createdAt)}]\n${displayText(r)}`)
    .join('\n\n');
  return `${head}\n\n${body}`;
}

export async function shareText(message: string): Promise<void> {
  await Share.share({ message });
}

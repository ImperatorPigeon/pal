// Настройки: распознавание, шаблоны Claude, словарик, хранение, ноут (фаза 3), диагностика.
import { useEffect, useState } from 'react';
import { Alert, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { router } from 'expo-router';
import { ExpoSpeechRecognitionModule } from 'expo-speech-recognition';
import { audioDirSizeBytes } from '../audio/files';
import { checkAndInstall, currentVersion } from '../lib/appUpdate';
import { askNotifyPermission } from '../lib/notify';
import { LOCALE } from '../audio/transcribe';
import { Glass } from '../components/Glass';
import { BackButton, Pill, SectionTitle, Sheet } from '../components/ui';
import { useLiveQuery } from '../data/hooks';
import { DEFAULT_SETTINGS, getSettings, setSetting, type Settings } from '../data/settings';
import { clock } from '../lib/format';
import { removePc, syncNow, useLaptop, type LaptopStatus } from '../sync/sync';
import { colors, fonts, layout, radius, spacing, type } from '../theme';

/** Раздел настроек — карточка со стеклом, как карточки записей. */
function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <View>
      <SectionTitle>{title}</SectionTitle>
      <Glass radius={radius.card} tint={colors.card} style={s.group}>
        {children}
      </Glass>
    </View>
  );
}

function Row({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <View style={s.row}>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={type.body}>{label}</Text>
        {hint ? <Text style={[type.meta, { color: colors.muted }]}>{hint}</Text> : null}
      </View>
      {children}
    </View>
  );
}

function TemplateEditor({ k, label }: { k: 'templateSummary' | 'templateReflection'; label: string }) {
  const { data } = useLiveQuery<Settings>(getSettings, [], DEFAULT_SETTINGS);
  const [value, setValue] = useState(data[k]);
  useEffect(() => setValue(data[k]), [data, k]);
  return (
    <View style={{ gap: spacing.xs }}>
      <Text style={type.meta}>{label}</Text>
      <TextInput
        value={value}
        onChangeText={setValue}
        onEndEditing={() => setSetting(k, value.trim() || DEFAULT_SETTINGS[k])}
        multiline
        style={s.template}
      />
    </View>
  );
}

const LAPTOP_STATUS: Record<LaptopStatus, string> = {
  unpaired: 'не подключён',
  online: 'онлайн',
  offline: 'офлайн',
  checking: 'проверяю…',
};

/** «Проверить обновления»: новая версия приложения с GitHub, сразу ставится (приложение перезапускается). */
function AppUpdateRow() {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const onCheck = async () => {
    setBusy(true);
    setMsg('проверяю…');
    try {
      const r = await checkAndInstall();
      setMsg(r === 'none' ? 'обновлений нет' : r === 'unavailable' ? 'в этой сборке обновления не работают' : 'ставлю…');
    } catch (e) {
      setMsg(`не вышло: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Group title="Приложение">
      <Row label="Версия" hint={msg ?? currentVersion()}>
        <Pill title={busy ? '…' : 'проверить обновления'} variant="light" disabled={busy} onPress={() => void onCheck()} />
      </Row>
    </Group>
  );
}

export default function SettingsScreen() {
  const { data: settings } = useLiveQuery<Settings>(getSettings, [], DEFAULT_SETTINGS);
  const laptop = useLaptop();
  const laptopHint =
    laptop.error ??
    (laptop.status === 'online'
      ? `очередь: ${laptop.queue}${laptop.lastSync ? ` · синк в ${clock(laptop.lastSync)}` : ''}`
      : laptop.status === 'offline'
        ? 'записи копятся и уйдут, когда ПК появится (дома, через раздачу или Tailscale); распознаёт телефон'
        : undefined);
  const [diag, setDiag] = useState<string[]>([]);
  const [sizeMb, setSizeMb] = useState<number | null>(null);

  useEffect(() => {
    try {
      setSizeMb(audioDirSizeBytes() / 1024 / 1024);
    } catch {
      setSizeMb(null);
    }
    (async () => {
      const lines: string[] = [];
      try {
        const loc = await ExpoSpeechRecognitionModule.getSupportedLocales({});
        const norm = (l: string) => l.toLowerCase().replace('_', '-');
        lines.push(`${LOCALE} поддерживается: ${loc.locales.some((l) => norm(l) === 'ru-ru') ? 'да' : 'нет'}`);
        lines.push(
          `${LOCALE} скачан на телефон (офлайн): ${loc.installedLocales.some((l) => norm(l) === 'ru-ru') ? 'да' : 'нет'}`,
        );
      } catch (e) {
        lines.push(`проверка языков: ${String(e)}`);
      }
      const perm = await ExpoSpeechRecognitionModule.getPermissionsAsync();
      lines.push(`доступ к распознаванию: ${perm.granted ? 'да' : 'нет'}`);
      setDiag(lines);
    })();
  }, []);

  return (
    <Sheet>
      <ScrollView contentContainerStyle={s.pad} keyboardShouldPersistTaps="handled">
        <View style={s.header}>
          <BackButton onPress={() => router.back()} />
          <Text style={type.headerDate}>Настройки</Text>
          <View style={{ width: layout.headerButton }} />
        </View>

        <AppUpdateRow />

        <Group title="Главный экран">
          <Row label="Мордочка пала" hint="глазки в верхней половине; листаешь записи — сворачиваются в полоску">
            <Switch value={settings.palFace} onValueChange={(v) => setSetting('palFace', v)} />
          </Row>
        </Group>

        <Group title="Распознавание">
        <Row label="Язык" hint="пока только русский">
          <Text style={type.body}>{LOCALE}</Text>
        </Row>
        <Row label="Только на телефоне" hint="аудио не уходит в Apple, работает без сети">
          <Switch value={settings.onDeviceOnly} onValueChange={(v) => setSetting('onDeviceOnly', v)} />
        </Row>
        <Row label="Словарик" hint="подсказки для распознавания и для Claude">
          <Pill title="открыть" variant="light" onPress={() => router.push('/dictionary')} />
        </Row>

        <Row label="Не сохранять записи короче 5 с" hint="случайные нажатия не попадут в список">
          <Switch value={settings.skipShort} onValueChange={(v) => setSetting('skipShort', v)} />
        </Row>

        <Row label="Уведомление «текст готов»" hint="если приложение свёрнуто">
          <Switch
            value={settings.notifyTextReady}
            onValueChange={async (v) => setSetting('notifyTextReady', v ? await askNotifyPermission() : false)}
          />
        </Row>
        </Group>

        <Group title="Claude">
        <Row label="Подставлять словарик" hint="вместо {словарик} в шаблоне">
          <Switch value={settings.dictionaryInPrompt} onValueChange={(v) => setSetting('dictionaryInPrompt', v)} />
        </Row>
          <TemplateEditor k="templateSummary" label="Шаблон «саммари» (кнопка «в Claude»)" />
          <TemplateEditor k="templateReflection" label="Шаблон «рефлексия за период»" />
        </Group>

        <Group title="ПК">
        <Row
          label="Статус"
          hint={laptop.status === 'online' && !laptop.error ? `новые записи распознаёт ${laptop.main} · ${laptopHint}` : laptopHint}
        >
          <Text style={type.body}>{LAPTOP_STATUS[laptop.status]}</Text>
        </Row>
        {laptop.pcs.map((pc) => (
          <Row
            key={pc.id}
            label={pc.name}
            hint={pc.online ? `на связи · ${pc.via}${pc.queue ? ` · очередь ${pc.queue}` : ''}` : 'не на связи'}
          >
            <Pill
              title="убрать"
              variant="danger"
              onPress={() =>
                Alert.alert(`Убрать «${pc.name}»?`, 'Записи останутся и тут, и на ПК — просто перестанут синхронизироваться.', [
                  { text: 'отмена', style: 'cancel' },
                  { text: 'убрать', style: 'destructive', onPress: () => void removePc(pc.id) },
                ])
              }
            />
          </Row>
        ))}
        <Row label={laptop.pcs.length ? 'Добавить ПК' : 'Подключить'} hint="окно pal на ПК → настройки → «QR для телефона»">
          <Pill title="сканировать QR" onPress={() => router.push('/pair')} />
        </Row>
        {laptop.status !== 'unpaired' ? (
          <>
            <Row label="Синхронизировать сейчас">
              <Pill title="синк" variant="light" onPress={() => void syncNow()} />
            </Row>
            <Row label="Аудио через Tailscale только по Wi-Fi" hint="дома и через раздачу с телефона — всегда; текст и правки — всегда">
              <Switch value={settings.wifiOnly} onValueChange={(v) => setSetting('wifiOnly', v)} />
            </Row>
          </>
        ) : null}
        </Group>

        <Group title="Хранение">
        <Row label="Аудио занимает" hint="удаление по сроку — позже">
          <Text style={type.body}>{sizeMb === null ? '—' : `${sizeMb.toFixed(1)} МБ`}</Text>
        </Row>
        </Group>

        <Group title="Диагностика">
        {diag.map((l) => (
          <Text key={l} style={[type.meta, s.mono]}>
            {l}
          </Text>
        ))}
        </Group>
      </ScrollView>
    </Sheet>
  );
}

const s = StyleSheet.create({
  pad: { paddingHorizontal: layout.screenPadX, paddingBottom: layout.navBand },
  group: { paddingHorizontal: layout.cardPadX, paddingVertical: spacing.lg, gap: spacing.lg },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
  },
  template: {
    fontFamily: fonts.regular,
    fontSize: 14,
    color: colors.ink,
    backgroundColor: 'rgba(255,255,255,0.06)',
    borderRadius: 12,
    padding: spacing.md,
    minHeight: 90,
    textAlignVertical: 'top',
  },
  mono: { color: colors.inkSoft, marginBottom: 2 },
});

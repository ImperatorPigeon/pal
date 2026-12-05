// Сопряжение с ноутом: сканируем QR из трея (pal → «QR для телефона»).
import { useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { BackButton, Pill, Sheet } from '../components/ui';
import { pairLaptop } from '../sync/sync';
import { colors, layout, radius, spacing, type } from '../theme';

export default function PairScreen() {
  const [perm, requestPerm] = useCameraPermissions();
  const [error, setError] = useState<string | null>(null);
  const busy = useRef(false);

  const onScan = async ({ data }: { data: string }) => {
    if (busy.current) return;
    busy.current = true;
    try {
      await pairLaptop(data);
      router.back();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setTimeout(() => (busy.current = false), 1500);
    }
  };

  return (
    <Sheet>
      <View style={s.pad}>
        <View style={s.header}>
          <BackButton onPress={() => router.back()} />
          <Text style={type.headerDate}>Ноут</Text>
          <View style={{ width: layout.iconButton }} />
        </View>
        {perm?.granted ? (
          <View style={s.cameraWrap}>
            <CameraView
              style={StyleSheet.absoluteFill}
              facing="back"
              barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
              onBarcodeScanned={onScan}
            />
          </View>
        ) : (
          <Pill title="разрешить камеру" onPress={requestPerm} style={{ alignSelf: 'flex-start' }} />
        )}
        {error ? <Text style={[type.body, { color: colors.danger }]}>{error}</Text> : null}
      </View>
    </Sheet>
  );
}

const s = StyleSheet.create({
  pad: { flex: 1, paddingHorizontal: layout.sheetPadX, paddingBottom: layout.sheetPadBottom, gap: spacing.xl },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  cameraWrap: { aspectRatio: 1, borderRadius: radius.player, overflow: 'hidden', backgroundColor: colors.frame },
});

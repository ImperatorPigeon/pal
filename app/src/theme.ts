// Единственное место для цветов, шрифтов и отступов (значения из Figma «pal»).
// Дизайн черновой — меняем здесь, а не в экранах.
import type { TextStyle } from 'react-native';

export const colors = {
  frame: '#000000', // чёрная рамка вокруг листа и нижняя панель
  sheet: '#FFFFFF', // белый лист с контентом
  ink: '#000000', // основной текст
  inkSoft: '#262626', // дни недели, рамки ячеек
  line: '#212121', // разделитель под шапкой, дорожка плеера
  muted: '#8A8A8A', // подсказки, плейсхолдеры
  player: '#0F0F0F', // фон плеера
  onDark: '#FFFFFF',
  accent: '#F279CE', // розовые точки: запись идёт, день с записями
  danger: '#D93636',
};

export const fonts = {
  light: 'Geologica_300Light',
  regular: 'Geologica_400Regular',
  medium: 'Geologica_500Medium',
  semibold: 'Geologica_600SemiBold',
  bold: 'Geologica_700Bold',
};

export const spacing = { xxs: 4, xs: 6, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 };

export const radius = { cell: 8, player: 16, sheet: 32, round: 999 };

export const layout = {
  sheetInset: 8, // отступ белого листа от краёв экрана
  sheetPadTop: 48,
  sheetPadX: 16,
  sheetPadBottom: 32,
  navHeight: 109, // нижняя панель записи (с учётом home indicator)
  iconButton: 25,
};

export const type: Record<string, TextStyle> = {
  dayTitle: { fontFamily: fonts.medium, fontSize: 32, color: colors.ink },
  headerDate: { fontFamily: fonts.medium, fontSize: 16, color: colors.ink },
  cardTitle: { fontFamily: fonts.semibold, fontSize: 18, color: colors.ink },
  body: { fontFamily: fonts.regular, fontSize: 14, lineHeight: 18, color: colors.ink },
  meta: { fontFamily: fonts.light, fontSize: 12, color: colors.ink },
  dayName: { fontFamily: fonts.light, fontSize: 10, color: colors.inkSoft },
  dayNum: { fontFamily: fonts.bold, fontSize: 12, color: colors.ink },
  timer: { fontFamily: fonts.regular, fontSize: 12, color: colors.onDark },
  button: { fontFamily: fonts.medium, fontSize: 14, color: colors.onDark },
  section: { fontFamily: fonts.semibold, fontSize: 14, color: colors.ink },
};

// Единственное место для цветов, шрифтов и отступов (значения из Figma «pal», тёмная версия).
// Меняем здесь, а не в экранах.
import type { TextStyle } from 'react-native';

export const colors = {
  bgTop: '#000000', // фон экрана — градиент сверху вниз
  bgBottom: '#371C2F',
  frame: '#000000',
  card: 'rgba(97,97,97,0.2)', // карточки, кнопки-таблетки, поле поиска
  cardSelected: 'rgba(255,255,255,0.2)', // выбранная карточка
  ink: '#FFFFFF', // основной текст
  inkSoft: 'rgba(255,255,255,0.5)', // плейсхолдер поиска, второстепенное
  line: 'rgba(255,255,255,0.15)', // разделители, рамки полей
  muted: 'rgba(255,255,255,0.5)', // подсказки
  track: '#797979', // дорожка плеера
  onDark: '#FFFFFF',
  accent: '#F279CE', // розовый: запись идёт, активный поиск
  danger: '#FF6B6B',
  dimOverlay: 'rgba(0,0,0,0.45)', // затемнение под поиском
};

export const fonts = {
  light: 'Geologica_300Light',
  regular: 'Geologica_400Regular',
  medium: 'Geologica_500Medium',
  semibold: 'Geologica_600SemiBold',
  bold: 'Geologica_700Bold',
};

export const spacing = { xxs: 4, xs: 6, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 };

export const radius = { card: 16, round: 999 };

export const layout = {
  screenPadTop: 48, // от верха экрана (или safe area)
  screenPadX: 24,
  cardPadX: 16,
  headerButton: 38, // высота круглых кнопок в шапке
  micButton: 78,
  recButton: 78,
  navBand: 152, // нижняя размытая полоса с микрофоном
};

export const type: Record<string, TextStyle> = {
  screenTitle: { fontFamily: fonts.medium, fontSize: 28, color: colors.ink },
  headerDate: { fontFamily: fonts.medium, fontSize: 16, color: colors.ink },
  listTitle: { fontFamily: fonts.semibold, fontSize: 16, color: colors.ink },
  listPreview: { fontFamily: fonts.regular, fontSize: 12, lineHeight: 15, color: colors.ink },
  listMeta: { fontFamily: fonts.light, fontSize: 10, color: colors.ink },
  cardTitle: { fontFamily: fonts.semibold, fontSize: 18, color: colors.ink },
  body: { fontFamily: fonts.regular, fontSize: 14, lineHeight: 18, color: colors.ink },
  meta: { fontFamily: fonts.light, fontSize: 12, color: colors.ink },
  timer: { fontFamily: fonts.regular, fontSize: 12, color: colors.onDark },
  button: { fontFamily: fonts.medium, fontSize: 14, color: colors.onDark },
  searchInput: { fontFamily: fonts.medium, fontSize: 16, color: colors.ink },
  section: { fontFamily: fonts.semibold, fontSize: 14, color: colors.ink },
};

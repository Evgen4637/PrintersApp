import React from 'react';
import { Platform, StyleSheet, View } from 'react-native';

interface WebFrameProps {
  // form — вход и выбор мастерской (карточки уже есть на самих экранах),
  // card — узкая карточка целиком (онбординг), page — основные экраны с нижним меню
  variant: 'form' | 'card' | 'page';
  children: React.ReactNode;
}

// Ограничивает ширину приложения в браузере. На телефоне ничего не добавляет.
export default function WebFrame({ variant, children }: WebFrameProps) {
  if (Platform.OS !== 'web') return <>{children}</>;

  return (
    <View style={[styles.background, variant === 'card' && styles.cardBackground]}>
      <View style={[styles.column, styles[variant]]}>{children}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  background: {
    flex: 1,
    alignItems: 'center',
    backgroundColor: '#f5f5f5',
  },
  cardBackground: {
    justifyContent: 'center',
    padding: 16,
  },
  column: {
    flex: 1,
    width: '100%',
  },
  form: {
    maxWidth: 460,
  },
  card: {
    maxWidth: 460,
    maxHeight: 680,
    borderRadius: 16,
    overflow: 'hidden',
    backgroundColor: '#ffffff',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 8,
  },
  page: {
    maxWidth: 960,
  },
});

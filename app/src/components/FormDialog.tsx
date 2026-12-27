import React from 'react';
import {
  View,
  Text,
  Modal,
  Keyboard,
  StyleSheet,
  TouchableWithoutFeedback,
} from 'react-native';
import { ensureImmersiveMode } from '../utils/useImmersiveMode';

interface FormDialogProps {
  visible: boolean;
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}

// Небольшое окно с полями ввода. На телефоне стоит в верхней части экрана, чтобы его не закрывала клавиатура;
// в браузере центрируется общими стилями (utils/webDialogs.web.ts).
export default function FormDialog({ visible, title, onClose, children }: FormDialogProps) {
  const close = () => {
    Keyboard.dismiss();
    onClose();
    ensureImmersiveMode();
  };

  return (
    <Modal
      visible={visible}
      transparent={true}
      animationType="fade"
      statusBarTranslucent={true}
      onShow={ensureImmersiveMode}
      onRequestClose={close}
    >
      <TouchableWithoutFeedback onPress={close}>
        <View style={styles.overlay}>
          <TouchableWithoutFeedback onPress={Keyboard.dismiss}>
            <View style={styles.content}>
              <Text style={styles.title}>{title}</Text>
              {children}
            </View>
          </TouchableWithoutFeedback>
        </View>
      </TouchableWithoutFeedback>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.5)',
    justifyContent: 'flex-start',
    paddingHorizontal: 20,
    paddingTop: 70,
  },
  content: {
    backgroundColor: 'white',
    borderRadius: 12,
    padding: 20,
    maxHeight: '90%',
    elevation: 5,
  },
  title: {
    fontSize: 18,
    fontWeight: 'bold',
    color: '#333',
    marginBottom: 16,
    textAlign: 'center',
  },
});

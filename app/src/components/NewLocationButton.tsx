import React, { useState } from 'react';
import { View, Text, TextInput, TouchableOpacity, StyleSheet, Alert, Keyboard } from 'react-native';
import { useTranslation } from 'react-i18next';
import storage from '../services/storage';
import BuildingSelector from './BuildingSelector';
import FormDialog from './FormDialog';

interface NewLocationButtonProps {
  // Созданное (или уже существующее такое же) помещение
  onCreated: (location: { building: string; room: string }) => void;
}

// «+ Новое помещение» в окнах выбора помещения — без перехода на вкладку «Помещения»
export default function NewLocationButton({ onCreated }: NewLocationButtonProps) {
  const { t } = useTranslation();
  const [visible, setVisible] = useState(false);
  const [building, setBuilding] = useState('');
  const [room, setRoom] = useState('');
  const [saving, setSaving] = useState(false);

  const open = () => {
    Keyboard.dismiss();
    setBuilding('');
    setRoom('');
    setVisible(true);
  };

  const save = async () => {
    if (saving) return;
    if (!building.trim()) {
      Alert.alert(t('common.error'), t('locations.enterBuildingError'));
      return;
    }
    if (!room.trim()) {
      Alert.alert(t('common.error'), t('locations.enterRoomError'));
      return;
    }
    setSaving(true);
    try {
      const location = await storage.findOrAddLocation(building, room);
      Keyboard.dismiss();
      setVisible(false);
      onCreated({ building: location.building, room: location.room });
    } catch (error) {
      console.error('Ошибка создания помещения:', error);
      Alert.alert(t('common.error'), t('locations.saveError'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <TouchableOpacity style={styles.openButton} onPress={open}>
        <Text style={styles.openButtonText}>{t('locations.newLocation')}</Text>
      </TouchableOpacity>

      <FormDialog visible={visible} title={t('locations.addTitle')} onClose={() => { if (!saving) setVisible(false); }}>
        <Text style={styles.label}>{t('locations.buildingLabel')}</Text>
        <BuildingSelector value={building} onChange={setBuilding} />
        <Text style={[styles.label, styles.roomLabel]}>{t('locations.roomLabel')}</Text>
        <TextInput
          style={styles.input}
          value={room}
          onChangeText={setRoom}
          placeholder={t('locations.roomPlaceholder')}
          placeholderTextColor="#999999"
          autoCapitalize="none"
        />
        <View style={styles.buttonRow}>
          <TouchableOpacity
            style={[styles.button, styles.cancelButton]}
            onPress={() => setVisible(false)}
            disabled={saving}
          >
            <Text style={styles.cancelButtonText}>{t('common.cancel')}</Text>
          </TouchableOpacity>
          <TouchableOpacity style={[styles.button, styles.saveButton]} onPress={save} disabled={saving}>
            <Text style={styles.saveButtonText}>{saving ? t('common.saving') : t('common.save')}</Text>
          </TouchableOpacity>
        </View>
      </FormDialog>
    </>
  );
}

const styles = StyleSheet.create({
  openButton: {
    marginHorizontal: 12,
    marginBottom: 10,
    paddingVertical: 10,
    borderRadius: 8,
    alignItems: 'center',
    backgroundColor: '#E3F2FD',
  },
  openButtonText: {
    color: '#1976D2',
    fontSize: 14,
    fontWeight: 'bold',
  },
  label: {
    fontSize: 14,
    fontWeight: '600',
    color: '#333',
    marginBottom: 8,
  },
  roomLabel: {
    marginTop: 16,
  },
  input: {
    borderWidth: 1,
    borderColor: '#ddd',
    borderRadius: 6,
    padding: 12,
    fontSize: 16,
    color: '#000000',
    backgroundColor: 'white',
  },
  buttonRow: {
    flexDirection: 'row',
    marginTop: 20,
    gap: 10,
  },
  button: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 8,
    alignItems: 'center',
  },
  cancelButton: {
    backgroundColor: '#e0e0e0',
  },
  cancelButtonText: {
    color: '#333',
    fontSize: 16,
    fontWeight: '600',
  },
  saveButton: {
    backgroundColor: '#2196F3',
  },
  saveButtonText: {
    color: 'white',
    fontSize: 16,
    fontWeight: '600',
  },
});

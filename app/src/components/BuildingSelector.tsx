import React, { useState } from 'react';
import {
  View,
  Text,
  TextInput,
  ScrollView,
  TouchableOpacity,
  Keyboard,
  StyleSheet,
} from 'react-native';
import { useTranslation } from 'react-i18next';
import storage from '../services/storage';
import FormDialog from './FormDialog';

interface BuildingSelectorProps {
  value: string;
  onChange: (building: string) => void;
}

// Поле «Здание»: выбор из зданий, которые уже есть у помещений, с поиском, или новое название.
// Отдельно здания не хранятся: новое появляется вместе с первым сохранённым помещением.
export default function BuildingSelector({ value, onChange }: BuildingSelectorProps) {
  const { t } = useTranslation();
  const [visible, setVisible] = useState(false);
  const [buildings, setBuildings] = useState<string[]>([]);
  const [query, setQuery] = useState('');
  const [isNew, setIsNew] = useState(false);
  const [newName, setNewName] = useState('');

  const open = async () => {
    Keyboard.dismiss();
    setQuery('');
    setIsNew(false);
    setNewName('');
    setVisible(true);
    try {
      const locations = await storage.getLocations();
      const names = new Set(locations.map(l => (l.building || '').trim()).filter(Boolean));
      setBuildings(Array.from(names).sort((a, b) => a.localeCompare(b, 'ru')));
    } catch (error) {
      console.error('Ошибка загрузки зданий:', error);
    }
  };

  const select = (building: string) => {
    Keyboard.dismiss();
    onChange(building);
    setVisible(false);
  };

  const confirmNew = () => {
    const name = newName.trim();
    if (!name) return;
    // Такое здание уже есть (без учёта регистра) — берём существующее написание
    select(buildings.find(b => b.toLowerCase() === name.toLowerCase()) || name);
  };

  const found = buildings.filter(b => b.toLowerCase().includes(query.trim().toLowerCase()));

  return (
    <>
      <TouchableOpacity style={styles.field} onPress={open} activeOpacity={0.7}>
        <Text style={value ? styles.fieldText : styles.fieldPlaceholder}>
          {value || t('locations.selectBuilding')}
        </Text>
        <Text style={styles.arrow}>▼</Text>
      </TouchableOpacity>

      <FormDialog visible={visible} title={t('locations.selectBuilding')} onClose={() => setVisible(false)}>
        {isNew ? (
          <>
            <TextInput
              style={styles.input}
              value={newName}
              onChangeText={setNewName}
              placeholder={t('locations.buildingPlaceholder')}
              placeholderTextColor="#999999"
              autoCapitalize="none"
              autoFocus={true}
              onSubmitEditing={confirmNew}
            />
            <View style={styles.buttonRow}>
              <TouchableOpacity style={[styles.button, styles.cancelButton]} onPress={() => setIsNew(false)}>
                <Text style={styles.cancelButtonText}>{t('common.cancel')}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.button, styles.saveButton, !newName.trim() && styles.disabled]}
                onPress={confirmNew}
                disabled={!newName.trim()}
              >
                <Text style={styles.saveButtonText}>{t('common.done')}</Text>
              </TouchableOpacity>
            </View>
          </>
        ) : (
          <>
            <TextInput
              style={styles.input}
              value={query}
              onChangeText={setQuery}
              placeholder={t('locations.searchBuilding')}
              placeholderTextColor="#999999"
              autoCapitalize="none"
            />
            <TouchableOpacity
              style={styles.newButton}
              onPress={() => {
                setNewName(found.length === 0 ? query.trim() : '');
                setIsNew(true);
              }}
            >
              <Text style={styles.newButtonText}>{t('locations.newBuilding')}</Text>
            </TouchableOpacity>
            <ScrollView style={styles.list} keyboardShouldPersistTaps="handled" nestedScrollEnabled={true}>
              {found.length === 0 ? (
                <Text style={styles.emptyText}>{t('common.notFound')}</Text>
              ) : (
                found.map(building => (
                  <TouchableOpacity key={building} style={styles.item} onPress={() => select(building)}>
                    <Text style={styles.itemText}>🏢 {building}</Text>
                    {building === value.trim() && <Text style={styles.check}>✓</Text>}
                  </TouchableOpacity>
                ))
              )}
            </ScrollView>
            <View style={styles.buttonRow}>
              <TouchableOpacity style={[styles.button, styles.cancelButton]} onPress={() => setVisible(false)}>
                <Text style={styles.cancelButtonText}>{t('common.close')}</Text>
              </TouchableOpacity>
            </View>
          </>
        )}
      </FormDialog>
    </>
  );
}

const styles = StyleSheet.create({
  field: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderWidth: 1,
    borderColor: '#ddd',
    borderRadius: 6,
    padding: 12,
    backgroundColor: 'white',
  },
  fieldText: {
    flex: 1,
    fontSize: 16,
    color: '#000000',
  },
  fieldPlaceholder: {
    flex: 1,
    fontSize: 16,
    color: '#999999',
  },
  arrow: {
    fontSize: 12,
    color: '#666',
    marginLeft: 8,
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
  newButton: {
    marginTop: 10,
    paddingVertical: 10,
    borderRadius: 8,
    alignItems: 'center',
    backgroundColor: '#E3F2FD',
  },
  newButtonText: {
    color: '#1976D2',
    fontSize: 14,
    fontWeight: 'bold',
  },
  list: {
    maxHeight: 250,
    marginTop: 10,
  },
  item: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 12,
    paddingHorizontal: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#f0f0f0',
  },
  itemText: {
    flex: 1,
    fontSize: 15,
    color: '#333',
  },
  check: {
    fontSize: 18,
    color: '#007AFF',
    fontWeight: 'bold',
    marginLeft: 8,
  },
  emptyText: {
    fontSize: 14,
    color: '#999',
    textAlign: 'center',
    padding: 20,
  },
  buttonRow: {
    flexDirection: 'row',
    marginTop: 14,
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
  disabled: {
    opacity: 0.5,
  },
});

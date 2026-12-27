import React, { useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';
import { toLocalDateString, parseLocalDate } from '../services/storage';
import FormDialog from './FormDialog';

interface DateFieldProps {
  title: string;
  value: string; // YYYY-MM-DD
  onChange: (date: string) => void;
}

// Поле даты с календарём (без нативных библиотек — одинаково на телефоне и в браузере)
export default function DateField({ title, value, onChange }: DateFieldProps) {
  const { t, i18n } = useTranslation();
  const locale = i18n.language === 'en' ? 'en-US' : 'ru-RU';
  const [visible, setVisible] = useState(false);
  const [month, setMonth] = useState(new Date());

  const selected = parseLocalDate(value);
  const today = toLocalDateString();

  const open = () => {
    const base = isNaN(selected.getTime()) ? new Date() : selected;
    setMonth(new Date(base.getFullYear(), base.getMonth(), 1));
    setVisible(true);
  };

  const shiftMonth = (count: number) =>
    setMonth(prev => new Date(prev.getFullYear(), prev.getMonth() + count, 1));

  const select = (date: string) => {
    onChange(date);
    setVisible(false);
  };

  // Недели месяца с понедельника; null — пустая ячейка
  const firstWeekday = (month.getDay() + 6) % 7;
  const daysInMonth = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const cells: (number | null)[] = [
    ...Array(firstWeekday).fill(null),
    ...Array.from({ length: daysInMonth }, (_, i) => i + 1),
  ];
  while (cells.length % 7 !== 0) cells.push(null);
  const weeks = Array.from({ length: cells.length / 7 }, (_, i) => cells.slice(i * 7, i * 7 + 7));
  // 1 января 2024 — понедельник
  const weekdays = Array.from({ length: 7 }, (_, i) =>
    new Date(2024, 0, 1 + i).toLocaleDateString(locale, { weekday: 'short' })
  );

  return (
    <>
      <TouchableOpacity style={styles.field} onPress={open} activeOpacity={0.7}>
        <Text style={styles.fieldText}>
          {isNaN(selected.getTime())
            ? value
            : selected.toLocaleDateString(locale, { day: '2-digit', month: '2-digit', year: 'numeric' })}
        </Text>
        <Text>📅</Text>
      </TouchableOpacity>

      <FormDialog visible={visible} title={title} onClose={() => setVisible(false)}>
        <View style={styles.monthRow}>
          <TouchableOpacity style={styles.arrow} onPress={() => shiftMonth(-12)}>
            <Text style={styles.arrowText}>«</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.arrow} onPress={() => shiftMonth(-1)}>
            <Text style={styles.arrowText}>‹</Text>
          </TouchableOpacity>
          <Text style={styles.monthText}>
            {month.toLocaleDateString(locale, { month: 'long', year: 'numeric' })}
          </Text>
          <TouchableOpacity style={styles.arrow} onPress={() => shiftMonth(1)}>
            <Text style={styles.arrowText}>›</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.arrow} onPress={() => shiftMonth(12)}>
            <Text style={styles.arrowText}>»</Text>
          </TouchableOpacity>
        </View>

        <View style={styles.week}>
          {weekdays.map(name => (
            <Text key={name} style={styles.weekday}>{name}</Text>
          ))}
        </View>
        {weeks.map((week, weekIndex) => (
          <View key={weekIndex} style={styles.week}>
            {week.map((day, dayIndex) => {
              if (day === null) return <View key={dayIndex} style={styles.day} />;
              const date = toLocalDateString(new Date(month.getFullYear(), month.getMonth(), day));
              const isSelected = date === value;
              return (
                <TouchableOpacity
                  key={dayIndex}
                  style={[styles.day, date === today && styles.dayToday, isSelected && styles.daySelected]}
                  onPress={() => select(date)}
                >
                  <Text style={[styles.dayText, isSelected && styles.dayTextSelected]}>{day}</Text>
                </TouchableOpacity>
              );
            })}
          </View>
        ))}

        <View style={styles.buttonRow}>
          <TouchableOpacity style={[styles.button, styles.cancelButton]} onPress={() => setVisible(false)}>
            <Text style={styles.cancelButtonText}>{t('common.cancel')}</Text>
          </TouchableOpacity>
          <TouchableOpacity style={[styles.button, styles.todayButton]} onPress={() => select(today)}>
            <Text style={styles.todayButtonText}>{t('dailyReport.today')}</Text>
          </TouchableOpacity>
        </View>
      </FormDialog>
    </>
  );
}

const styles = StyleSheet.create({
  field: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#ddd',
    borderRadius: 6,
    paddingHorizontal: 10,
    paddingVertical: 8,
    backgroundColor: '#fff',
  },
  fieldText: {
    fontSize: 14,
    color: '#000000',
  },
  monthRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 10,
  },
  monthText: {
    flex: 1,
    fontSize: 15,
    fontWeight: '600',
    color: '#333',
    textAlign: 'center',
  },
  arrow: {
    width: 36,
    height: 36,
    justifyContent: 'center',
    alignItems: 'center',
  },
  arrowText: {
    fontSize: 22,
    color: '#FF5722',
  },
  week: {
    flexDirection: 'row',
  },
  weekday: {
    flex: 1,
    fontSize: 12,
    color: '#999',
    textAlign: 'center',
    marginBottom: 4,
  },
  day: {
    flex: 1,
    height: 40,
    justifyContent: 'center',
    alignItems: 'center',
    borderRadius: 8,
  },
  dayToday: {
    backgroundColor: '#FBE9E7',
  },
  daySelected: {
    backgroundColor: '#FF5722',
  },
  dayText: {
    fontSize: 15,
    color: '#333',
  },
  dayTextSelected: {
    color: 'white',
    fontWeight: 'bold',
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
  todayButton: {
    backgroundColor: '#FF5722',
  },
  todayButtonText: {
    color: 'white',
    fontSize: 16,
    fontWeight: '600',
  },
});

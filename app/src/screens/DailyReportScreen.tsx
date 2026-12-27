import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Alert,
  TextInput,
  Platform,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { Ionicons } from '@expo/vector-icons';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import * as FileSystem from 'expo-file-system/legacy';
import storage, { isPartsCommitError, toLocalDateString, MANUAL_ADJUSTMENT_GROUP } from '../services/storage';
import DateField from '../components/DateField';
import { printHtml } from '../utils/webFiles';
import { isExcluded, isWriteOff } from '../utils/reportActions';
import { DailyReportEntry, DailyAction, ReportsHistory } from '../models/types';

type TabType = 'current' | 'history';

// ГГГГ-ММ-ДД → ДД.ММ.ГГГГ
const toDisplayDate = (date: string) => date.split('-').reverse().join('.');

// Действия, которые учитываются в итогах и PDF (галочка «учитывать» не снята)
const countIncluded = (entries: DailyReportEntry[]) =>
  entries.reduce((sum, entry) => sum + entry.actions.filter(action => !isExcluded(action)).length, 0);

export default function DailyReportScreen() {
  const { t, i18n } = useTranslation();
  const insets = useSafeAreaInsets();
  const todayStr = toLocalDateString();
  const [activeTab, setActiveTab] = useState<TabType>('current');
  const [startDate, setStartDate] = useState(todayStr);
  const [endDate, setEndDate] = useState(todayStr);
  const [currentReport, setCurrentReport] = useState<Map<string, DailyReportEntry[]>>(new Map());
  const [history, setHistory] = useState<ReportsHistory[]>([]);
  const [filteredHistory, setFilteredHistory] = useState<ReportsHistory[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedHistoryDate, setSelectedHistoryDate] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [reportError, setReportError] = useState(false);
  const [fromCache, setFromCache] = useState(false);
  const [showOffline, setShowOffline] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [savingAction, setSavingAction] = useState<string | null>(null);

  useEffect(() => {
    loadData();
  }, []);

  // Отчёт обновляется сам, в том числе при списаниях с другого устройства
  useEffect(() => {
    setReportError(false);
    return storage.subscribeToPeriodReport(
      startDate,
      endDate,
      (report, isFromCache) => {
        setCurrentReport(report);
        setFromCache(isFromCache);
      },
      error => {
        console.error('Ошибка загрузки отчета за период:', error);
        setCurrentReport(new Map());
        setReportError(true);
      }
    );
  }, [startDate, endDate, reloadKey]);

  // Предупреждение о связи — с задержкой, чтобы не мелькало при обычной загрузке
  useEffect(() => {
    if (!fromCache) {
      setShowOffline(false);
      return;
    }
    const timer = setTimeout(() => setShowOffline(true), 3000);
    return () => clearTimeout(timer);
  }, [fromCache]);

  const loadData = async () => {
    setLoading(true);
    try {
      const historyData = await storage.getReportsHistory();
      setHistory(historyData);
      setFilteredHistory(historyData);
    } catch (error) {
      console.error('Ошибка загрузки данных:', error);
    } finally {
      setLoading(false);
    }
  };

  // Начало позже конца (и наоборот) — подтягиваем вторую дату
  const handleStartChange = (date: string) => {
    setStartDate(date);
    if (date > endDate) setEndDate(date);
  };

  const handleEndChange = (date: string) => {
    setEndDate(date);
    if (date < startDate) setStartDate(date);
  };

  const groupTitle = (name: string) => (name === MANUAL_ADJUSTMENT_GROUP ? t('dailyReport.manualAdjustment') : name);

  const handleExportPDF = async () => {
    try {
      if (countIncluded(Array.from(currentReport.values()).flat()) === 0) {
        Alert.alert(t('common.info'), t('dailyReport.noDataForPdf'));
        return;
      }

      const [activePrinters, archivedPrinters, allModels] = await Promise.all([
        storage.getPrinters(),
        storage.getArchivedPrinters(),
        storage.getModels(),
      ]);
      const allPrinters = [...activePrinters, ...archivedPrinters];

      let rowsHtml = '';
      let totalActionsCount = 0;
      const locale = i18n.language === 'en' ? 'en-US' : 'ru-RU';

      currentReport.forEach((entries, printerName) => {
        const printer = allPrinters.find(p => p.name.toLowerCase() === printerName.toLowerCase());
        const model = printer ? allModels.find(m => m.id === printer.modelId) : null;
        const isManual = printerName === MANUAL_ADJUSTMENT_GROUP;
        const modelName = isManual ? '' : model ? model.name : '—';
        const locationText = isManual ? '' : printer?.location
          ? [printer.location.building, printer.location.room].map(s => (s || '').trim()).filter(Boolean).join(', ') || '—'
          : '—';

        entries.forEach(entry => {
          entry.actions.filter(action => !isExcluded(action)).forEach(action => {
            totalActionsCount++;
            const dateText = action.timestamp ? toDisplayDate(toLocalDateString(new Date(action.timestamp))) : '';
            const writeOff = isWriteOff(action);
            // Название хранится как «номер - описание»
            const partText = writeOff ? action.partName!.replace(' - ', ' — ') : t('dailyReport.noWriteOff');

            rowsHtml += `
              <tr>
                <td style="padding: 8px; border: 1px solid #ddd;">${dateText}</td>
                <td style="padding: 8px; border: 1px solid #ddd; font-weight: bold;">${groupTitle(printerName)}</td>
                <td style="padding: 8px; border: 1px solid #ddd;">${modelName}</td>
                <td style="padding: 8px; border: 1px solid #ddd;">${locationText}</td>
                <td style="padding: 8px; border: 1px solid #ddd;">${partText}</td>
                <td style="padding: 8px; border: 1px solid #ddd;">${writeOff ? action.quantity : ''}</td>
              </tr>
            `;
          });
        });
      });

      const htmlContent = `
        <!DOCTYPE html>
        <html>
          <head>
            <meta charset="utf-8" />
            <title>${t('dailyReport.pdfTitle')}</title>
            <style>
              body { font-family: Arial, sans-serif; padding: 20px; color: #333; }
              h1 { color: #007AFF; font-size: 22px; margin-bottom: 5px; }
              .period { font-size: 14px; color: #666; margin-bottom: 20px; }
              table { width: 100%; border-collapse: collapse; margin-top: 10px; }
              th { background-color: #007AFF; color: white; padding: 10px; border: 1px solid #007AFF; text-align: left; font-size: 13px; }
              td { font-size: 12px; }
              tr:nth-child(even) { background-color: #f9f9f9; }
              .footer { margin-top: 20px; font-size: 12px; color: #888; text-align: right; }
            </style>
          </head>
          <body>
            <h1>${t('dailyReport.pdfTitle')}</h1>
            <div class="period">
              <strong>${t('dailyReport.periodLabel')}</strong> ${t('dailyReport.fromPeriod')} ${toDisplayDate(startDate)} ${t('dailyReport.toPeriod')} ${toDisplayDate(endDate)} | 
              <strong>${t('dailyReport.totalRecordsLabel')}</strong> ${totalActionsCount}
            </div>
            <table>
              <thead>
                <tr>
                  <th>${t('dailyReport.colDate')}</th>
                  <th>${t('dailyReport.colPrinterName')}</th>
                  <th>${t('dailyReport.colModel')}</th>
                  <th>${t('dailyReport.colPlacement')}</th>
                  <th>${t('dailyReport.colPart')}</th>
                  <th>${t('dailyReport.colQuantity')}</th>
                </tr>
              </thead>
              <tbody>
                ${rowsHtml}
              </tbody>
            </table>
            <div class="footer">
              ${t('dailyReport.generatedAt')} ${new Date().toLocaleString(locale)}
            </div>
          </body>
        </html>
      `;

      // Имя файла: report_ДД_ММ_ГГГГ.pdf или report_ДД_ММ_ГГГГ-ДД_ММ_ГГГГ.pdf для периода
      const toFileDate = (str: string) => {
        const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str.trim());
        return m ? `${m[3]}_${m[2]}_${m[1]}` : str.trim().replace(/[^0-9A-Za-z]+/g, '_');
      };
      const startPart = toFileDate(startDate);
      const endPart = toFileDate(endDate);
      const fileName = startPart === endPart ? `report_${startPart}.pdf` : `report_${startPart}-${endPart}.pdf`;

      // В браузере — окно печати с готовым именем файла (сохранение в PDF выбирается там)
      if (Platform.OS === 'web') {
        await printHtml(htmlContent, fileName.replace(/\.pdf$/, ''));
        return;
      }

      const { uri: printedUri } = await Print.printToFileAsync({ html: htmlContent });

      let uri = printedUri;
      if (FileSystem.cacheDirectory) {
        const target = `${FileSystem.cacheDirectory}${fileName}`;
        try {
          await FileSystem.deleteAsync(target, { idempotent: true });
          await FileSystem.copyAsync({ from: printedUri, to: target });
          uri = target;
        } catch (copyError) {
          console.error('Не удалось переименовать PDF:', copyError);
        }
      }

      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(uri, {
          mimeType: 'application/pdf',
          dialogTitle: t('dailyReport.pdfDialogTitle'),
          UTI: 'com.adobe.pdf',
        });
      } else {
        Alert.alert(t('common.success'), t('dailyReport.pdfSuccess', { uri }));
      }
    } catch (error: any) {
      console.error('Ошибка при экспорте PDF:', error);
      Alert.alert(t('common.error'), t('dailyReport.pdfExportError'));
    }
  };

  const filterHistory = (items: ReportsHistory[], query: string) => {
    if (!query.trim()) {
      setFilteredHistory(items);
    } else {
      setFilteredHistory(
        items.filter(historyItem =>
          historyItem.report.entries.some(entry => entry.printerName.toLowerCase().includes(query.toLowerCase()))
        )
      );
    }
  };

  const handleSearch = (query: string) => {
    setSearchQuery(query);
    filterHistory(history, query);
  };

  const formatDate = (dateStr: string) => {
    const date = new Date(dateStr);
    return date.toLocaleDateString('ru-RU', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    });
  };

  const actionKey = (action: DailyAction) => `${action.sourceId}_${action.id || action.timestamp}`;

  const showActionError = (error: unknown, fallback: string) => {
    console.error('[DailyReportScreen] Ошибка изменения записи:', error);
    Alert.alert(t('common.error'), isPartsCommitError(error) ? error.message : fallback);
  };

  // Записи журнала и корректировок обновит подписка, сохранённые отчёты перечитываем сами
  const refreshAfterChange = async () => {
    const historyData = await storage.getReportsHistory();
    setHistory(historyData);
    filterHistory(historyData, searchQuery);
    setReloadKey(prev => prev + 1);
  };

  const handleToggleExcluded = async (action: DailyAction) => {
    if (savingAction !== null) return;
    setSavingAction(actionKey(action));
    try {
      await storage.setReportActionExcluded(action, !isExcluded(action));
      await refreshAfterChange();
    } catch (error) {
      showActionError(error, t('dailyReport.changeError'));
    } finally {
      setSavingAction(null);
    }
  };

  // Что будет с остатком детали при удалении записи
  const getDeleteMessage = async (action: DailyAction) => {
    if (action.source === 'movement') return t('dailyReport.deleteManualText');
    if (action.source === 'history') return t('dailyReport.deleteSavedText');
    if (!action.partId || !(action.quantity > 0)) return t('dailyReport.deleteNoPartText');
    const part = `${action.partName} (x${action.quantity})`;
    const exists = (await storage.getParts()).some(p => p.id === action.partId);
    return t(exists ? 'dailyReport.deleteRestockText' : 'dailyReport.deleteMissingPartText', { part });
  };

  const handleDeleteAction = async (action: DailyAction) => {
    Alert.alert(t('dailyReport.deleteTitle'), await getDeleteMessage(action), [
      { text: t('common.cancel'), style: 'cancel', onPress: () => {} },
      {
        text: t('common.delete'),
        style: 'destructive',
        onPress: async () => {
          try {
            await storage.deleteReportAction(action);
            await refreshAfterChange();
          } catch (error) {
            showActionError(error, t('dailyReport.deleteLogError'));
          }
        },
      },
    ]);
  };

  const renderAction = (action: DailyAction, actionIndex: number, printerName: string) => {
    const excluded = isExcluded(action);
    const displayPrinter = printerName && printerName !== 'Не указан' ? printerName : (action.printerName || 'Не указан');

    const isManual = printerName === MANUAL_ADJUSTMENT_GROUP;
    const isTaskEntry = Boolean(
      action.description &&
      action.description.trim() &&
      action.description !== 'Обслуживание'
    );
    const titleText = isManual
      ? t(action.actionType === 'delete' ? 'dailyReport.partDeleted' : 'dailyReport.manualDecrease')
      : isTaskEntry ? action.description!.trim() : 'Обслуживание';

    return (
      <View key={`${action.id || action.timestamp || 'action'}_${actionIndex}`} style={[styles.actionItem, excluded && styles.actionItemExcluded]}>
        <View style={styles.actionHeader}>
          <Text style={[styles.actionType, excluded && styles.excludedText]}>{titleText}</Text>
          <View style={styles.actionRightHeader}>
            <Text style={styles.actionTime}>
              {new Date(action.timestamp).toLocaleString('ru-RU', {
                ...(startDate !== endDate && { day: '2-digit', month: '2-digit', year: 'numeric' }),
                hour: '2-digit',
                minute: '2-digit',
              })}
            </Text>
            <TouchableOpacity style={styles.deleteActionBtn} onPress={() => handleDeleteAction(action)}>
              <Text style={styles.deleteActionText}>✕</Text>
            </TouchableOpacity>
          </View>
        </View>
        {!isManual && (
          <Text style={[styles.actionPrinter, excluded && styles.excludedText]}>
            {t('dailyReport.printerLabel', { printer: displayPrinter })}
          </Text>
        )}
        <Text style={[styles.actionPart, excluded && styles.excludedText]}>
          {t('dailyReport.partLabel', { part: isWriteOff(action) ? `${action.partName} (x${action.quantity})` : t('dailyReport.noWriteOff') })}
        </Text>
        <TouchableOpacity
          style={[styles.includeRow, savingAction === actionKey(action) && styles.includeRowSaving]}
          onPress={() => handleToggleExcluded(action)}
          disabled={savingAction !== null}
        >
          <Ionicons
            name={excluded ? 'square-outline' : 'checkbox'}
            size={20}
            color={excluded ? '#999' : '#4CAF50'}
          />
          <Text style={[styles.includeText, excluded && styles.excludedText]}>{t('dailyReport.include')}</Text>
        </TouchableOpacity>
      </View>
    );
  };

  const renderPrinterGroup = (printerName: string, entries: DailyReportEntry[], groupIndex: number = 0) => {
    const allActionsWithIndices: { action: DailyAction; originalIndex: number }[] = [];
    entries.forEach(entry => {
      entry.actions.forEach((action, idx) => {
        allActionsWithIndices.push({ action, originalIndex: idx });
      });
    });

    allActionsWithIndices.sort((a, b) => new Date(b.action.timestamp).getTime() - new Date(a.action.timestamp).getTime());

    return (
      <View key={`${printerName}_${groupIndex}`} style={styles.printerGroup}>
        <View style={styles.printerGroupHeader}>
          <Text style={styles.printerGroupName}>{groupTitle(printerName)}</Text>
          <Text style={styles.actionsCount}>{t('dailyReport.actionsCount', { count: countIncluded(entries) })}</Text>
        </View>
        {allActionsWithIndices.map(({ action }, index) =>
          renderAction(action, index, printerName)
        )}
      </View>
    );
  };

  const renderCurrentTab = () => {
    const totalActions = countIncluded(Array.from(currentReport.values()).flat());

    return (
      <ScrollView contentContainerStyle={{ paddingBottom: insets.bottom + 20 }}>
        <View style={styles.periodCard}>
          <Text style={styles.periodTitle}>{t('dailyReport.periodTitle')}</Text>
          <View style={styles.periodRow}>
            <View style={styles.periodField}>
              <Text style={styles.periodLabel}>{t('dailyReport.fromLabel')}</Text>
              <DateField title={t('dailyReport.fromLabel')} value={startDate} onChange={handleStartChange} />
            </View>
            <View style={styles.periodField}>
              <Text style={styles.periodLabel}>{t('dailyReport.toLabel')}</Text>
              <DateField title={t('dailyReport.toLabel')} value={endDate} onChange={handleEndChange} />
            </View>
          </View>
          <TouchableOpacity style={styles.pdfButton} onPress={handleExportPDF}>
            <Text style={styles.pdfButtonText}>{t('dailyReport.exportPdfButton')}</Text>
          </TouchableOpacity>
        </View>

        <View style={styles.summaryCard}>
          <Text style={styles.summaryTitle}>{t('dailyReport.summaryTitle')}</Text>
          <View style={styles.summaryRow}>
            <Text style={styles.summaryLabel}>{t('dailyReport.printersCountLabel')}</Text>
            <Text style={styles.summaryValue}>
              {Array.from(currentReport.entries())
                .filter(([name, entries]) => name !== MANUAL_ADJUSTMENT_GROUP && countIncluded(entries) > 0).length}
            </Text>
          </View>
          <View style={styles.summaryRow}>
            <Text style={styles.summaryLabel}>{t('dailyReport.totalActionsLabel')}</Text>
            <Text style={styles.summaryValue}>{totalActions}</Text>
          </View>
        </View>

        {(reportError || showOffline) && (
          <Text style={styles.warningText}>
            {t(reportError ? 'dailyReport.loadError' : 'dailyReport.offlineWarning')}
          </Text>
        )}

        {currentReport.size === 0 ? (
          <View style={styles.emptyState}>
            <Text style={styles.emptyText}>{t('common.emptyList')}</Text>
          </View>
        ) : (
          Array.from(currentReport.entries()).map(([printerName, entries], groupIndex) =>
            renderPrinterGroup(printerName, entries, groupIndex)
          )
        )}
      </ScrollView>
    );
  };

  const renderHistoryTab = () => {
    const uniqueDates = [...new Set(filteredHistory.map(h => h.date))].sort().reverse();

    const handleDateSelect = (date: string) => {
      if (selectedHistoryDate === date) {
        setSelectedHistoryDate(null);
      } else {
        setSelectedHistoryDate(date);
      }
    };

    const renderHistoryDate = (date: string, dateIndex: number) => {
      const dayHistory = filteredHistory.filter(h => h.date === date);
      const totalActions = dayHistory.reduce(
        (sum, h) => sum + countIncluded(h.report.entries),
        0
      );

      return (
        <View key={`${date}_${dateIndex}`} style={styles.historyDateGroup}>
          <TouchableOpacity
            style={[
              styles.historyDateHeader,
              selectedHistoryDate === date && styles.historyDateHeaderSelected,
            ]}
            onPress={() => handleDateSelect(date)}
          >
            <View>
              <Text style={styles.historyDateText}>{formatDate(date)}</Text>
              <Text style={styles.historyDateSubtext}>
                {t('dailyReport.historySubtext', { entries: dayHistory.length, actions: totalActions })}
              </Text>
            </View>
            <Text style={styles.historyArrow}>
              {selectedHistoryDate === date ? '▲' : '▼'}
            </Text>
          </TouchableOpacity>

          {selectedHistoryDate === date && (
            <View style={styles.historyDetails}>
              {dayHistory.map((historyItem, hIdx) => (
                <View key={`${historyItem.id || 'hist'}_${hIdx}`} style={styles.historyItem}>
                  <Text style={styles.historyItemTitle}>
                    Завершено: {new Date(historyItem.completedAt).toLocaleTimeString('ru-RU')}
                  </Text>
                  {historyItem.report.entries.map((entry, eIdx) => (
                    <View key={`${entry.printerName || 'entry'}_${eIdx}`} style={styles.historyPrinterEntry}>
                      <Text style={styles.historyPrinterName}>{entry.printerName}</Text>
                      {entry.actions.map((action, idx) => (
                        <View key={`${action.id || action.timestamp || 'act'}_${idx}`} style={styles.historyActionItem}>
                          <Text style={[styles.historyActionText, isExcluded(action) && styles.excludedText]}>
                            {action.description || 'Обслуживание'} ({action.partName && action.partName !== 'без списания' ? `${action.partName} x${action.quantity}` : t('dailyReport.noWriteOff')})
                          </Text>
                        </View>
                      ))}
                    </View>
                  ))}
                </View>
              ))}
            </View>
          )}
        </View>
      );
    };

    return (
      <>
        <View style={styles.searchContainer}>
          <TextInput
            style={styles.searchInput}
            placeholder={t('dailyReport.searchPlaceholder')}
            value={searchQuery}
            onChangeText={handleSearch}
          />
        </View>

        {filteredHistory.length === 0 ? (
          <View style={styles.emptyState}>
            <Text style={styles.emptyText}>
              {searchQuery ? t('common.notFound') : t('dailyReport.historyEmpty')}
            </Text>
          </View>
        ) : (
          <ScrollView contentContainerStyle={[styles.historyList, { paddingBottom: 100 }]}>
            {uniqueDates.map((date, dateIndex) => renderHistoryDate(date, dateIndex))}
          </ScrollView>
        )}
      </>
    );
  };

  if (loading) {
    return (
      <View style={styles.container}>
        <Text>{t('common.loading')}</Text>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <View style={[styles.header, { paddingTop: insets.top + 10 }]}>
        <Text style={styles.title}>{t('dailyReport.title')}</Text>
      </View>

      {/* Tabs */}
      <View style={styles.tabsContainer}>
        <TouchableOpacity
          style={[styles.tab, activeTab === 'current' && styles.tabActive]}
          onPress={() => setActiveTab('current')}
        >
          <Text style={[styles.tabText, activeTab === 'current' && styles.tabTextActive]}>
            {t('dailyReport.currentTab')}
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.tab, activeTab === 'history' && styles.tabActive]}
          onPress={() => setActiveTab('history')}
        >
          <Text style={[styles.tabText, activeTab === 'history' && styles.tabTextActive]}>
            {t('dailyReport.historyTab')}
          </Text>
        </TouchableOpacity>
      </View>

      {activeTab === 'current' ? renderCurrentTab() : renderHistoryTab()}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#f5f5f5',
  },
  header: {
    padding: 20,
    backgroundColor: '#FF5722',
    alignItems: 'center',
  },
  title: {
    fontSize: 24,
    fontWeight: 'bold',
    color: 'white',
  },
  tabsContainer: {
    flexDirection: 'row',
    backgroundColor: 'white',
    margin: 10,
    borderRadius: 8,
    overflow: 'hidden',
  },
  tab: {
    flex: 1,
    paddingVertical: 12,
    alignItems: 'center',
    backgroundColor: 'white',
  },
  tabActive: {
    backgroundColor: '#FF5722',
  },
  tabText: {
    fontSize: 16,
    fontWeight: '600',
    color: '#666',
  },
  tabTextActive: {
    color: 'white',
  },
  controls: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'center',
    padding: 15,
    backgroundColor: 'white',
    margin: 10,
    borderRadius: 8,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 4,
    elevation: 3,
  },
  finishButton: {
    backgroundColor: '#4CAF50',
    padding: 12,
    borderRadius: 6,
    alignItems: 'center',
    marginHorizontal: 10,
    marginBottom: 10,
  },
  warningText: {
    marginHorizontal: 15,
    marginBottom: 10,
    fontSize: 14,
    color: '#D32F2F',
    textAlign: 'center',
  },
  finishButtonText: {
    color: 'white',
    fontWeight: 'bold',
    fontSize: 16,
  },
  periodCard: {
    backgroundColor: 'white',
    margin: 10,
    padding: 15,
    borderRadius: 8,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 4,
    elevation: 3,
  },
  periodTitle: {
    fontSize: 16,
    fontWeight: 'bold',
    color: '#333',
    marginBottom: 10,
  },
  periodRow: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: 12,
  },
  periodField: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  periodLabel: {
    fontSize: 14,
    color: '#555',
    fontWeight: '600',
  },
  pdfButton: {
    backgroundColor: '#007AFF',
    paddingVertical: 10,
    paddingHorizontal: 16,
    borderRadius: 6,
    alignItems: 'center',
  },
  pdfButtonText: {
    color: 'white',
    fontSize: 15,
    fontWeight: 'bold',
  },
  summaryCard: {
    backgroundColor: 'white',
    margin: 10,
    padding: 15,
    borderRadius: 8,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 4,
    elevation: 3,
  },
  summaryTitle: {
    fontSize: 16,
    fontWeight: 'bold',
    color: '#333',
    marginBottom: 10,
  },
  summaryRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 5,
  },
  summaryLabel: {
    fontSize: 14,
    color: '#666',
  },
  summaryValue: {
    fontSize: 14,
    fontWeight: 'bold',
    color: '#333',
  },
  emptyState: {
    padding: 40,
    alignItems: 'center',
    marginTop: 20,
  },
  emptyText: {
    fontSize: 16,
    color: '#666',
  },
  printerGroup: {
    backgroundColor: 'white',
    margin: 10,
    marginTop: 5,
    borderRadius: 8,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 4,
    elevation: 3,
    overflow: 'hidden',
  },
  printerGroupHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 12,
    backgroundColor: '#E3F2FD',
    borderBottomWidth: 1,
    borderBottomColor: '#BBDEFB',
  },
  printerGroupName: {
    fontSize: 16,
    fontWeight: 'bold',
    color: '#1976D2',
  },
  actionsCount: {
    fontSize: 12,
    color: '#666',
    backgroundColor: 'rgba(255,255,255,0.8)',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 10,
  },
  actionItem: {
    padding: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#f0f0f0',
  },
  actionItemExcluded: {
    backgroundColor: '#f5f5f5',
  },
  excludedText: {
    color: '#aaa',
  },
  includeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    marginTop: 6,
    paddingVertical: 2,
    paddingRight: 10,
  },
  includeRowSaving: {
    opacity: 0.4,
  },
  includeText: {
    marginLeft: 6,
    fontSize: 13,
    color: '#444',
  },
  actionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  actionRightHeader: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  deleteActionBtn: {
    marginLeft: 10,
    paddingHorizontal: 6,
    paddingVertical: 2,
    backgroundColor: '#FFEBEE',
    borderRadius: 4,
  },
  deleteActionText: {
    color: '#D32F2F',
    fontWeight: 'bold',
    fontSize: 14,
  },
  actionType: {
    fontSize: 16,
    fontWeight: 'bold',
    color: '#FF9500',
    flex: 1,
  },
  actionTime: {
    fontSize: 12,
    color: '#999',
  },
  actionDescription: {
    fontSize: 14,
    color: '#444',
    marginBottom: 4,
  },
  actionPrinter: {
    fontSize: 13,
    color: '#1565C0',
    fontWeight: '500',
    marginBottom: 2,
  },
  actionPart: {
    fontSize: 13,
    color: '#666',
    fontStyle: 'italic',
  },
  footer: {
    padding: 20,
    alignItems: 'center',
    marginTop: 10,
  },
  footerText: {
    fontSize: 12,
    color: '#999',
    fontStyle: 'italic',
  },
  searchContainer: {
    padding: 15,
    backgroundColor: 'white',
    margin: 10,
    borderRadius: 8,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 4,
    elevation: 3,
  },
  searchInput: {
    borderWidth: 1,
    borderColor: '#ddd',
    borderRadius: 6,
    padding: 12,
    fontSize: 14,
  },
  historyList: {
    padding: 15,
  },
  historyDateGroup: {
    backgroundColor: 'white',
    marginBottom: 10,
    borderRadius: 8,
    overflow: 'hidden',
  },
  historyDateHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 15,
    backgroundColor: '#E3F2FD',
  },
  historyDateHeaderSelected: {
    backgroundColor: '#BBDEFB',
  },
  historyDateText: {
    fontSize: 16,
    fontWeight: 'bold',
    color: '#1976D2',
  },
  historyDateSubtext: {
    fontSize: 12,
    color: '#666',
    marginTop: 2,
  },
  historyArrow: {
    fontSize: 16,
    color: '#1976D2',
    fontWeight: 'bold',
  },
  historyDetails: {
    padding: 15,
  },
  historyItem: {
    marginBottom: 12,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#f0f0f0',
  },
  historyItemTitle: {
    fontSize: 13,
    color: '#666',
    marginBottom: 8,
    fontStyle: 'italic',
  },
  historyPrinterEntry: {
    marginBottom: 8,
    padding: 8,
    backgroundColor: '#f9f9f9',
    borderRadius: 4,
  },
  historyPrinterName: {
    fontSize: 14,
    fontWeight: 'bold',
    color: '#333',
    marginBottom: 4,
  },
  historyActionItem: {
    marginLeft: 8,
    marginTop: 4,
  },
  historyActionText: {
    fontSize: 13,
    color: '#555',
  },
});
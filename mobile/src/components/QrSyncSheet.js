import React, { useEffect, useMemo, useState } from 'react';
import {
  Modal,
  View,
  Text,
  TextInput,
  Pressable,
  ScrollView,
  Switch,
  Share,
  Platform,
  StyleSheet,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { CameraView, useCameraPermissions } from 'expo-camera';
import {
  RADIUS,
  TABULAR_NUMS,
  hapticError,
  hapticLight,
  hapticSelection,
  hapticSuccess,
} from '../theme/tokens';
import {
  DEFAULT_SYNC_BASE_URL,
  decodeSyncPayload,
  encodeSyncPayload,
  generateQrMatrix,
} from '../services/qrSync';

function QrMatrixView({ value, maxSize = 220 }) {
  const { size, rows } = useMemo(() => generateQrMatrix(value), [value]);
  const cellSize = Math.max(2, Math.floor(maxSize / Math.max(1, size)));
  const totalPx = cellSize * size;

  return (
    <View style={styles.qrFrame}>
      <View
        style={{
          width: totalPx,
          height: totalPx,
          backgroundColor: '#FFFFFF',
        }}
      >
        {rows.map((row, rIdx) => (
          <View key={rIdx} style={{ flexDirection: 'row', height: cellSize }}>
            {row.map((dark, cIdx) => (
              <View
                key={cIdx}
                style={{
                  width: cellSize,
                  height: cellSize,
                  backgroundColor: dark ? '#16161A' : '#FFFFFF',
                }}
              />
            ))}
          </View>
        ))}
      </View>
    </View>
  );
}

export default function QrSyncSheet({
  visible,
  initialToken = '',
  onClose,
  blocks = [],
  tasks = [],
  categories = [],
  settings,
  onApplySync,
  onToast,
  theme,
}) {
  const [tab, setTab] = useState('send'); // 'send' | 'scan'
  const [includeApiKey, setIncludeApiKey] = useState(false);
  const [manualInput, setManualInput] = useState('');
  const [decodedPreview, setDecodedPreview] = useState(null);
  const [scanError, setScanError] = useState('');
  const [scanningActive, setScanningActive] = useState(false);

  const [cameraPermission, requestCameraPermission] = useCameraPermissions();

  useEffect(() => {
    if (!visible) {
      setScanningActive(false);
      return;
    }
    setScanError('');
    if (initialToken) {
      try {
        const parsed = decodeSyncPayload(initialToken);
        setDecodedPreview(parsed);
        setTab('scan');
      } catch (err) {
        setScanError(err?.message || 'Invalid sync link');
        setTab('scan');
      }
    } else {
      setDecodedPreview(null);
      setTab('send');
    }
  }, [visible, initialToken]);

  const baseUrl = useMemo(() => {
    if (Platform.OS === 'web' && typeof window !== 'undefined' && window.location?.origin) {
      return window.location.origin;
    }
    return DEFAULT_SYNC_BASE_URL;
  }, []);

  const syncPayload = useMemo(
    () =>
      encodeSyncPayload({
        blocks,
        tasks,
        categories,
        settings,
        includeApiKey,
        baseUrl,
      }),
    [blocks, tasks, categories, settings, includeApiKey, baseUrl]
  );

  const handleCopy = async (text, label) => {
    hapticLight();
    try {
      if (Platform.OS === 'web' && typeof navigator !== 'undefined' && navigator.clipboard) {
        await navigator.clipboard.writeText(text);
        if (onToast) onToast(`${label} copied to clipboard`);
        return;
      }
      await Share.share({ message: text });
    } catch {
      if (onToast) onToast(`Could not share ${label.toLowerCase()}`);
    }
  };

  const handleDecodeRaw = (raw) => {
    setScanError('');
    try {
      const parsed = decodeSyncPayload(raw);
      setDecodedPreview(parsed);
      setScanningActive(false);
      hapticSuccess();
    } catch (err) {
      hapticError();
      setScanError(err?.message || 'Could not decode sync QR code.');
    }
  };

  const handleStartCamera = async () => {
    setScanError('');
    if (Platform.OS === 'web') {
      setScanError('Camera QR scanning works in the mobile app (Expo Go). Paste a sync link or code below on Web.');
      return;
    }
    const perm = await requestCameraPermission();
    if (!perm?.granted) {
      hapticError();
      setScanError('Camera permission is required to scan a Sync QR code.');
      return;
    }
    hapticLight();
    setScanningActive(true);
  };

  const handleConfirmApply = () => {
    if (!decodedPreview) return;
    hapticSuccess();
    const res = onApplySync(decodedPreview);
    if (onToast) {
      onToast(
        `Synced ${res.blockCount} block${res.blockCount === 1 ? '' : 's'} & ${res.taskCount} new task${res.taskCount === 1 ? '' : 's'}`
      );
    }
    setDecodedPreview(null);
    setManualInput('');
    onClose();
  };

  return (
    <Modal
      visible={visible}
      animationType="fade"
      transparent
      onRequestClose={onClose}
    >
      <View style={[styles.backdrop, { backgroundColor: theme.overlay }]}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />

        <View
          style={[
            styles.sheet,
            { backgroundColor: theme.surface, borderColor: theme.border },
          ]}
        >
          {/* Header */}
          <View style={[styles.header, { borderBottomColor: theme.border }]}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Ionicons name="qr-code-outline" size={20} color={theme.accent} />
              <Text style={[styles.title, { color: theme.ink }]}>
                Sync Web &amp; Mobile
              </Text>
            </View>
            <Pressable
              onPress={onClose}
              hitSlop={8}
              style={[styles.closeBtn, { backgroundColor: theme.surfaceAlt }]}
            >
              <Ionicons name="close" size={20} color={theme.ink} />
            </Pressable>
          </View>

          {/* Mode Tabs */}
          <View style={styles.tabWrap}>
            <View
              style={[
                styles.segControl,
                { backgroundColor: theme.surfaceAlt, borderColor: theme.border },
              ]}
            >
              {[
                { key: 'send', label: 'Show QR Code' },
                { key: 'scan', label: 'Scan / Paste' },
              ].map((item) => {
                const active = tab === item.key;
                return (
                  <Pressable
                    key={item.key}
                    onPress={() => {
                      hapticSelection();
                      setTab(item.key);
                      setScanError('');
                    }}
                    style={[
                      styles.segBtn,
                      active && { backgroundColor: theme.surface },
                    ]}
                  >
                    <Text
                      style={[
                        styles.segText,
                        { color: active ? theme.ink : theme.inkSecondary },
                      ]}
                    >
                      {item.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          <ScrollView
            contentContainerStyle={styles.body}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
          >
            {tab === 'send' ? (
              <>
                <Text style={[styles.helper, { color: theme.inkSecondary }]}>
                  Scan this QR code from the Cadence mobile app (or your phone camera) to sync your timetable, tasks, and preferences instantly — no account required.
                </Text>

                <View style={styles.qrCenter}>
                  <QrMatrixView value={syncPayload.url} maxSize={224} />
                  <Text
                    style={[styles.statsText, { color: theme.inkMuted }, TABULAR_NUMS]}
                  >
                    {syncPayload.blockCount} blocks · {syncPayload.taskCount} tasks ·{' '}
                    {syncPayload.byteLength} B
                  </Text>
                </View>

                <View
                  style={[
                    styles.toggleCard,
                    { backgroundColor: theme.bg, borderColor: theme.border },
                  ]}
                >
                  <View style={{ flex: 1, paddingRight: 10 }}>
                    <Text style={[styles.toggleTitle, { color: theme.ink }]}>
                      Include Google AI Studio Key
                    </Text>
                    <Text style={[styles.toggleSub, { color: theme.inkSecondary }]}>
                      Turn on to beam your API key to your other device in the same scan
                    </Text>
                  </View>
                  <Switch
                    value={includeApiKey}
                    onValueChange={(v) => {
                      hapticSelection();
                      setIncludeApiKey(v);
                    }}
                    trackColor={{ false: theme.borderStrong, true: theme.accent }}
                    thumbColor="#FFFFFF"
                  />
                </View>

                <View style={styles.btnRow}>
                  <Pressable
                    onPress={() => handleCopy(syncPayload.url, 'Sync link')}
                    style={[
                      styles.secondaryBtn,
                      { backgroundColor: theme.surfaceAlt, borderColor: theme.border },
                    ]}
                  >
                    <Ionicons name="link-outline" size={16} color={theme.ink} />
                    <Text style={[styles.secondaryBtnText, { color: theme.ink }]}>
                      Copy Link
                    </Text>
                  </Pressable>
                  <Pressable
                    onPress={() => handleCopy(syncPayload.code, 'Sync code')}
                    style={[styles.primaryBtn, { backgroundColor: theme.primary }]}
                  >
                    <Ionicons name="copy-outline" size={16} color={theme.primaryInk} />
                    <Text style={[styles.primaryBtnText, { color: theme.primaryInk }]}>
                      Copy Code
                    </Text>
                  </Pressable>
                </View>
              </>
            ) : (
              <>
                {decodedPreview ? (
                  <View
                    style={[
                      styles.previewBox,
                      { backgroundColor: theme.bg, borderColor: theme.accent },
                    ]}
                  >
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                      <Ionicons name="checkmark-circle" size={20} color={theme.accent} />
                      <Text style={[styles.previewTitle, { color: theme.ink }]}>
                        Sync Ready to Apply
                      </Text>
                    </View>
                    <Text style={[styles.previewMeta, { color: theme.inkSecondary }]}>
                      • {decodedPreview.summary.blockCount} scheduled timetable blocks
                      {'\n'}• {decodedPreview.summary.taskCount} tasks (merged without duplicates)
                      {decodedPreview.summary.hasApiKey
                        ? '\n• Includes Google AI Studio API key'
                        : ''}
                    </Text>
                    <Text style={[styles.toggleSub, { color: theme.inkMuted }]}>
                      Your current timetable will be saved to Undo history before applying.
                    </Text>
                    <View style={styles.btnRow}>
                      <Pressable
                        onPress={() => setDecodedPreview(null)}
                        style={[
                          styles.secondaryBtn,
                          { backgroundColor: theme.surfaceAlt, borderColor: theme.border },
                        ]}
                      >
                        <Text style={[styles.secondaryBtnText, { color: theme.ink }]}>
                          Discard
                        </Text>
                      </Pressable>
                      <Pressable
                        onPress={handleConfirmApply}
                        style={[styles.primaryBtn, { backgroundColor: theme.primary }]}
                      >
                        <Ionicons name="checkmark" size={16} color={theme.primaryInk} />
                        <Text style={[styles.primaryBtnText, { color: theme.primaryInk }]}>
                          Apply Sync
                        </Text>
                      </Pressable>
                    </View>
                  </View>
                ) : (
                  <>
                    {Platform.OS !== 'web' ? (
                      <View style={styles.cameraSection}>
                        {scanningActive && cameraPermission?.granted ? (
                          <View
                            style={[
                              styles.cameraBox,
                              { borderColor: theme.accent },
                            ]}
                          >
                            <CameraView
                              style={StyleSheet.absoluteFill}
                              facing="back"
                              barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
                              onBarcodeScanned={({ data }) => {
                                if (data) handleDecodeRaw(data);
                              }}
                            />
                            <View style={styles.scanReticle} />
                            <Pressable
                              onPress={() => setScanningActive(false)}
                              style={[styles.stopCamBtn, { backgroundColor: theme.primary }]}
                            >
                              <Text style={[styles.primaryBtnText, { color: theme.primaryInk }]}>
                                Cancel Camera
                              </Text>
                            </Pressable>
                          </View>
                        ) : (
                          <Pressable
                            onPress={handleStartCamera}
                            style={[
                              styles.primaryBtn,
                              { backgroundColor: theme.primary, width: '100%' },
                            ]}
                          >
                            <Ionicons name="camera-outline" size={18} color={theme.primaryInk} />
                            <Text style={[styles.primaryBtnText, { color: theme.primaryInk }]}>
                              Open Camera to Scan QR
                            </Text>
                          </Pressable>
                        )}
                      </View>
                    ) : null}

                    <View style={{ gap: 8 }}>
                      <Text style={[styles.toggleTitle, { color: theme.ink }]}>
                        Paste Sync Link or Code
                      </Text>
                      <TextInput
                        value={manualInput}
                        onChangeText={setManualInput}
                        placeholder="https://…?sync=… or CADENCE1:…"
                        placeholderTextColor={theme.inkMuted}
                        multiline
                        autoCapitalize="none"
                        autoCorrect={false}
                        style={[
                          styles.pasteInput,
                          {
                            backgroundColor: theme.bg,
                            borderColor: theme.borderStrong,
                            color: theme.ink,
                          },
                        ]}
                      />
                      <Pressable
                        onPress={() => handleDecodeRaw(manualInput)}
                        style={[
                          styles.secondaryBtn,
                          {
                            backgroundColor: theme.surfaceAlt,
                            borderColor: theme.border,
                            width: '100%',
                          },
                        ]}
                      >
                        <Ionicons name="download-outline" size={16} color={theme.ink} />
                        <Text style={[styles.secondaryBtnText, { color: theme.ink }]}>
                          Preview Sync Data
                        </Text>
                      </Pressable>
                    </View>
                  </>
                )}

                {scanError ? (
                  <Text style={[styles.errorText, { color: theme.danger }]}>
                    {scanError}
                  </Text>
                ) : null}
              </>
            )}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 16,
  },
  sheet: {
    width: '100%',
    maxWidth: 440,
    maxHeight: '88%',
    borderRadius: RADIUS.xl,
    borderWidth: 1,
    overflow: 'hidden',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingVertical: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  title: {
    fontSize: 17,
    fontWeight: '700',
  },
  closeBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabWrap: {
    paddingHorizontal: 18,
    paddingTop: 12,
  },
  segControl: {
    flexDirection: 'row',
    padding: 3,
    borderRadius: RADIUS.md,
    borderWidth: 1,
  },
  segBtn: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: RADIUS.sm,
    alignItems: 'center',
  },
  segText: {
    fontSize: 13.5,
    fontWeight: '700',
  },
  body: {
    padding: 18,
    gap: 14,
  },
  helper: {
    fontSize: 13.5,
    lineHeight: 19,
  },
  qrCenter: {
    alignItems: 'center',
    gap: 10,
    paddingVertical: 4,
  },
  qrFrame: {
    padding: 16,
    borderRadius: RADIUS.lg,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E7E5DF',
  },
  statsText: {
    fontSize: 12,
    fontWeight: '600',
  },
  toggleCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderRadius: RADIUS.md,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  toggleTitle: {
    fontSize: 14,
    fontWeight: '600',
  },
  toggleSub: {
    fontSize: 12,
    lineHeight: 16,
    marginTop: 2,
  },
  btnRow: {
    flexDirection: 'row',
    gap: 10,
  },
  primaryBtn: {
    flex: 1,
    minHeight: 46,
    borderRadius: RADIUS.md,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
  },
  primaryBtnText: {
    fontSize: 14.5,
    fontWeight: '700',
  },
  secondaryBtn: {
    flex: 1,
    minHeight: 46,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
  },
  secondaryBtnText: {
    fontSize: 14.5,
    fontWeight: '600',
  },
  cameraSection: {
    gap: 10,
  },
  cameraBox: {
    height: 250,
    borderRadius: RADIUS.lg,
    borderWidth: 2,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  scanReticle: {
    width: 150,
    height: 150,
    borderRadius: 16,
    borderWidth: 2,
    borderColor: '#FFFFFF',
    backgroundColor: 'transparent',
  },
  stopCamBtn: {
    position: 'absolute',
    bottom: 12,
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 999,
  },
  pasteInput: {
    minHeight: 74,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    padding: 12,
    fontSize: 16,
    textAlignVertical: 'top',
  },
  previewBox: {
    borderRadius: RADIUS.lg,
    borderWidth: 1.5,
    padding: 16,
    gap: 10,
  },
  previewTitle: {
    fontSize: 16,
    fontWeight: '700',
  },
  previewMeta: {
    fontSize: 14,
    lineHeight: 21,
  },
  errorText: {
    fontSize: 13,
    fontWeight: '600',
  },
});

import React, { useState, useMemo } from 'react';
import {
  View,
  Text,
  Pressable,
  ScrollView,
  StyleSheet,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useApp } from '../context/AppContext';
import TaskEditorSheet from '../components/TaskEditorSheet';
import {
  DAYS_SHORT,
  RADIUS,
  TABULAR_NUMS,
  cardShadow,
  formatDuration,
  formatTimeRange,
  getCategory,
  getCategoryTint,
  getPriorityMeta,
  hapticLight,
  hapticMedium,
  hapticSelection,
  hapticSuccess,
} from '../theme/tokens';

const PRIORITY_RANK = { urgent: 0, high: 1, medium: 2, low: 3 };

export default function TasksScreen({ theme, onToast }) {
  const {
    blocks,
    tasks,
    categories,
    settings,
    addTask,
    updateTask,
    toggleTaskDone,
    deleteTask,
    startTimer,
    setActiveTab,
  } = useApp();

  const filterCategories = useMemo(
    () => (categories || []).filter((c) => c.slug !== 'personal'),
    [categories]
  );

  const [statusFilter, setStatusFilter] = useState('active'); // 'active' | 'done'
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [editorVisible, setEditorVisible] = useState(false);
  const [editingTask, setEditingTask] = useState(null);

  const isDark = theme.mode === 'dark';

  const blockLookup = useMemo(() => {
    const map = {};
    (blocks || []).forEach((b) => {
      map[`${b.dayOfWeek}-${b.slotIndex}`] = b;
    });
    return map;
  }, [blocks]);

  const activeCount = useMemo(
    () => (tasks || []).filter((t) => t.status !== 'done').length,
    [tasks]
  );

  const doneCount = useMemo(
    () => (tasks || []).filter((t) => t.status === 'done').length,
    [tasks]
  );

  const filteredTasks = useMemo(() => {
    return (tasks || [])
      .filter((t) => {
        const isDone = t.status === 'done';
        if (statusFilter === 'active' && isDone) return false;
        if (statusFilter === 'done' && !isDone) return false;
        if (categoryFilter !== 'all' && t.categorySlug !== categoryFilter) {
          return false;
        }
        return true;
      })
      .sort((a, b) => {
        const pDiff =
          (PRIORITY_RANK[a.priority] ?? 2) - (PRIORITY_RANK[b.priority] ?? 2);
        if (pDiff !== 0) return pDiff;
        return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
      });
  }, [tasks, statusFilter, categoryFilter]);

  const openNewTask = () => {
    hapticLight();
    setEditingTask(null);
    setEditorVisible(true);
  };

  const openEditTask = (task) => {
    hapticLight();
    setEditingTask(task);
    setEditorVisible(true);
  };

  const handleSaveTask = (payload) => {
    if (editingTask && editingTask.id) {
      updateTask(editingTask.id, payload);
      if (onToast) onToast('Task updated');
    } else {
      addTask(payload);
      if (onToast) onToast('Task added');
    }
  };

  const handleDeleteTask = (id) => {
    deleteTask(id);
    if (onToast) onToast('Task deleted');
  };

  const handleToggleDone = (task) => {
    if (task.status !== 'done') {
      hapticSuccess();
    } else {
      hapticSelection();
    }
    toggleTaskDone(task.id);
  };

  const handleFocusTask = (task) => {
    hapticMedium();
    startTimer({
      mode: 'pomodoro',
      durationMinutes: task.estimateMinutes || settings?.pomodoroWorkMin || 50,
      categorySlug: task.categorySlug || 'study',
      taskId: task.id,
    });
    setActiveTab('focus');
  };

  return (
    <View style={[styles.container, { backgroundColor: theme.bg }]}>
      {/* Header */}
      <View style={styles.header}>
        <View>
          <Text style={[styles.title, { color: theme.ink }]}>Tasks</Text>
          <Text style={[styles.subtitle, { color: theme.inkSecondary }, TABULAR_NUMS]}>
            {activeCount} active · {doneCount} completed
          </Text>
        </View>

        <Pressable
          onPress={openNewTask}
          accessibilityRole="button"
          accessibilityLabel="Add new task"
          style={({ pressed }) => [
            styles.addBtn,
            {
              backgroundColor: theme.primary,
              transform: [{ scale: pressed ? 0.97 : 1 }],
            },
          ]}
        >
          <Ionicons name="add" size={18} color={theme.primaryInk} />
          <Text style={[styles.addBtnText, { color: theme.primaryInk }]}>
            Add Task
          </Text>
        </Pressable>
      </View>

      {/* Status Toggle */}
      <View style={styles.controlsWrap}>
        <View
          style={[
            styles.statusTrack,
            { backgroundColor: theme.surfaceAlt, borderColor: theme.border },
          ]}
        >
          {[
            { key: 'active', label: `Active (${activeCount})` },
            { key: 'done', label: `Done (${doneCount})` },
          ].map((item) => {
            const selected = statusFilter === item.key;
            return (
              <Pressable
                key={item.key}
                onPress={() => {
                  hapticSelection();
                  setStatusFilter(item.key);
                }}
                style={[
                  styles.statusBtn,
                  selected && {
                    backgroundColor: theme.surface,
                    borderColor: theme.border,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.statusText,
                    { color: selected ? theme.ink : theme.inkSecondary },
                    TABULAR_NUMS,
                  ]}
                >
                  {item.label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {/* Horizontal Category Filter Pills (shown once categories exist) */}
        {filterCategories.length > 0 ? (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.catFilterRow}
          >
            <Pressable
              onPress={() => {
                hapticSelection();
                setCategoryFilter('all');
              }}
              style={({ pressed }) => [
                styles.catFilterPill,
                {
                  backgroundColor:
                    categoryFilter === 'all' ? theme.primary : theme.surface,
                  borderColor:
                    categoryFilter === 'all' ? theme.primary : theme.border,
                  transform: [{ scale: pressed ? 0.97 : 1 }],
                },
              ]}
            >
              <Text
                style={[
                  styles.catFilterText,
                  {
                    color:
                      categoryFilter === 'all'
                        ? theme.primaryInk
                        : theme.inkSecondary,
                  },
                ]}
              >
                All
              </Text>
            </Pressable>

            {filterCategories.map((cat) => {
              const slug = cat.slug;
              const active = categoryFilter === slug;
              return (
                <Pressable
                  key={slug}
                  onPress={() => {
                    hapticSelection();
                    setCategoryFilter(slug);
                  }}
                  style={({ pressed }) => [
                    styles.catFilterPill,
                    {
                      backgroundColor: active
                        ? getCategoryTint(slug, isDark, categories)
                        : theme.surface,
                      borderColor: active ? cat.color : theme.border,
                      transform: [{ scale: pressed ? 0.97 : 1 }],
                    },
                  ]}
                >
                  <View style={[styles.catDot, { backgroundColor: cat.color }]} />
                  <Text
                    style={[
                      styles.catFilterText,
                      { color: active ? cat.color : theme.ink },
                    ]}
                  >
                    {cat.shortName || cat.name}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        ) : null}
      </View>

      {/* Task List */}
      <ScrollView
        contentContainerStyle={styles.listContent}
        showsVerticalScrollIndicator={false}
      >
        {filteredTasks.length === 0 ? (
          <View
            style={[
              styles.emptyCard,
              { backgroundColor: theme.surface, borderColor: theme.border },
            ]}
          >
            <Ionicons
              name={
                statusFilter === 'done'
                  ? 'checkmark-done-circle-outline'
                  : 'layers-outline'
              }
              size={30}
              color={theme.inkMuted}
            />
            <Text style={[styles.emptyTitle, { color: theme.ink }]}>
              {statusFilter === 'done'
                ? 'No completed tasks here yet'
                : 'Your queue is clear'}
            </Text>
            <Text style={[styles.emptySub, { color: theme.inkSecondary }]}>
              {statusFilter === 'done'
                ? 'Check off active tasks as you finish focus blocks.'
                : 'Add a task here or speak one directly on the Voice tab.'}
            </Text>
          </View>
        ) : (
          filteredTasks.map((task) => {
            const cat = getCategory(task.categorySlug);
            const prio = getPriorityMeta(task.priority);
            const isDone = task.status === 'done';
            const subtasks = Array.isArray(task.subtasks) ? task.subtasks : [];
            const doneSubtasks = subtasks.filter((s) => s.done).length;
            const slotBlock =
              typeof task.scheduledDay === 'number' &&
              typeof task.scheduledSlot === 'number'
                ? blockLookup[`${task.scheduledDay}-${task.scheduledSlot}`]
                : null;
            const slotBadge =
              typeof task.scheduledDay === 'number'
                ? slotBlock
                  ? `${DAYS_SHORT[task.scheduledDay]} · ${formatTimeRange(
                      slotBlock.startTime,
                      slotBlock.endTime
                    )}`
                  : DAYS_SHORT[task.scheduledDay]
                : null;

            return (
              <View
                key={task.id}
                style={[
                  styles.taskCard,
                  {
                    backgroundColor: theme.surface,
                    borderColor: theme.border,
                    opacity: isDone ? 0.72 : 1,
                  },
                  cardShadow(theme),
                ]}
              >
                <View style={[styles.catBar, { backgroundColor: cat.color }]} />

                {/* Tactile Checkbox (44x44 target) */}
                <Pressable
                  onPress={() => handleToggleDone(task)}
                  hitSlop={4}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: isDone }}
                  accessibilityLabel={`Mark ${task.title} ${isDone ? 'active' : 'done'}`}
                  style={styles.checkBtn}
                >
                  <Ionicons
                    name={isDone ? 'checkmark-circle' : 'ellipse-outline'}
                    size={24}
                    color={isDone ? theme.accent : theme.borderStrong}
                  />
                </Pressable>

                {/* Task Body (tap to edit) */}
                <Pressable
                  onPress={() => openEditTask(task)}
                  style={styles.taskBody}
                >
                  <Text
                    style={[
                      styles.taskTitle,
                      {
                        color: isDone ? theme.inkMuted : theme.ink,
                        textDecorationLine: isDone ? 'line-through' : 'none',
                      },
                    ]}
                  >
                    {task.title}
                  </Text>

                  <View style={styles.metaRow}>
                    <View
                      style={[
                        styles.metaPill,
                        { backgroundColor: getCategoryTint(cat.slug, isDark) },
                      ]}
                    >
                      <Text style={[styles.metaPillText, { color: cat.color }]}>
                        {cat.shortName}
                      </Text>
                    </View>

                    <View
                      style={[
                        styles.metaPill,
                        { backgroundColor: theme.surfaceAlt },
                      ]}
                    >
                      <Text style={[styles.metaPillText, { color: prio.color }]}>
                        {prio.label}
                      </Text>
                    </View>

                    {task.estimateMinutes ? (
                      <Text
                        style={[
                          styles.metaText,
                          { color: theme.inkSecondary },
                          TABULAR_NUMS,
                        ]}
                      >
                        {formatDuration(task.estimateMinutes)}
                      </Text>
                    ) : null}

                    {subtasks.length > 0 ? (
                      <View style={styles.subBadge}>
                        <Ionicons
                          name="list-outline"
                          size={12}
                          color={theme.inkSecondary}
                        />
                        <Text
                          style={[
                            styles.metaText,
                            { color: theme.inkSecondary },
                            TABULAR_NUMS,
                          ]}
                        >
                          {doneSubtasks}/{subtasks.length}
                        </Text>
                      </View>
                    ) : null}
                  </View>

                  {slotBadge ? (
                    <View style={styles.slotRow}>
                      <Ionicons
                        name="calendar-outline"
                        size={12}
                        color={theme.inkMuted}
                      />
                      <Text
                        style={[styles.slotText, { color: theme.inkSecondary }, TABULAR_NUMS]}
                      >
                        {slotBadge}
                      </Text>
                    </View>
                  ) : null}
                </Pressable>

                {/* Quick Focus CTA on active tasks */}
                {!isDone ? (
                  <Pressable
                    onPress={() => handleFocusTask(task)}
                    accessibilityRole="button"
                    accessibilityLabel={`Start focus timer for ${task.title}`}
                    style={({ pressed }) => [
                      styles.focusBtn,
                      {
                        backgroundColor: theme.accentSoft,
                        borderColor: theme.accent,
                        transform: [{ scale: pressed ? 0.95 : 1 }],
                      },
                    ]}
                  >
                    <Ionicons name="play" size={14} color={theme.accent} />
                  </Pressable>
                ) : null}
              </View>
            );
          })
        )}
      </ScrollView>

      <TaskEditorSheet
        visible={editorVisible}
        task={editingTask}
        blocks={blocks}
        onClose={() => setEditorVisible(false)}
        onSave={handleSaveTask}
        onDelete={handleDeleteTask}
        theme={theme}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingTop: 12,
    paddingBottom: 10,
  },
  title: {
    fontSize: 22,
    fontWeight: '700',
    letterSpacing: -0.5,
  },
  subtitle: {
    fontSize: 13,
    marginTop: 2,
  },
  addBtn: {
    minHeight: 42,
    paddingHorizontal: 14,
    borderRadius: RADIUS.pill,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  addBtnText: {
    fontSize: 13.5,
    fontWeight: '700',
  },
  controlsWrap: {
    gap: 10,
    paddingBottom: 8,
  },
  statusTrack: {
    marginHorizontal: 18,
    flexDirection: 'row',
    borderRadius: RADIUS.md,
    borderWidth: 1,
    padding: 4,
    gap: 4,
  },
  statusBtn: {
    flex: 1,
    minHeight: 38,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    borderColor: 'transparent',
    alignItems: 'center',
    justifyContent: 'center',
  },
  statusText: {
    fontSize: 13,
    fontWeight: '700',
  },
  catFilterRow: {
    paddingHorizontal: 18,
    gap: 8,
  },
  catFilterPill: {
    minHeight: 36,
    paddingHorizontal: 12,
    borderRadius: RADIUS.pill,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  catDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
  },
  catFilterText: {
    fontSize: 12.5,
    fontWeight: '700',
  },
  listContent: {
    paddingHorizontal: 18,
    paddingTop: 6,
    paddingBottom: 30,
    gap: 10,
  },
  emptyCard: {
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    padding: 28,
    alignItems: 'center',
    gap: 8,
    marginTop: 12,
  },
  emptyTitle: {
    fontSize: 16,
    fontWeight: '700',
  },
  emptySub: {
    fontSize: 13.5,
    textAlign: 'center',
    lineHeight: 19,
  },
  taskCard: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: RADIUS.md,
    borderWidth: 1,
    paddingVertical: 11,
    paddingLeft: 10,
    paddingRight: 12,
    gap: 6,
  },
  catBar: {
    width: 3.5,
    borderRadius: 2,
    alignSelf: 'stretch',
    minHeight: 36,
  },
  checkBtn: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  taskBody: {
    flex: 1,
    gap: 6,
    paddingVertical: 2,
  },
  taskTitle: {
    fontSize: 15,
    fontWeight: '600',
    lineHeight: 20,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  metaPill: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
  },
  metaPillText: {
    fontSize: 11,
    fontWeight: '700',
  },
  metaText: {
    fontSize: 12,
    fontWeight: '600',
  },
  subBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
  },
  slotRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  slotText: {
    fontSize: 12,
    fontWeight: '500',
  },
  focusBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 4,
  },
});

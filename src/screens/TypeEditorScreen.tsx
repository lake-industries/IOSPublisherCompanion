import React, { useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ScrollView,
  StyleSheet,
  Alert,
} from 'react-native';
import { useProjects } from '../context/ProjectContext';
import { NavigationProps } from '../types';
import {
  GraphSchema,
  NodeKindDef,
  PortDef,
  ParamDef,
  NODE_REGISTRY,
  nodeOutputPorts,
  parseGraphSchema,
  createStarterGraph,
  evalExpression,
} from '../schema/graphSchema';
import { uuid } from '../utils/uuid';

const IDENT_RE = /^[A-Za-z_]\w*$/;

const newTypeDraft = (): NodeKindDef => ({
  kind: `custom_${uuid().slice(0, 8)}`,
  title: '',
  family: 'custom',
  inputs: [{ id: 'a' }, { id: 'b' }],
  outputs: [{ id: 'out' }],
  params: [],
  expression: 'a + b',
  swift: 'a + b',
});

const PARAM_TYPES: Array<ParamDef['type']> = ['number', 'string', 'boolean'];

interface TypeFormProps {
  draft: NodeKindDef;
  onChange: (draft: NodeKindDef) => void;
  onSave: () => void;
  onDelete: (() => void) | null;
  onCancel: () => void;
}

const TypeForm: React.FC<TypeFormProps> = ({ draft, onChange, onSave, onDelete, onCancel }) => {
  const updateInput = (i: number, updates: Partial<PortDef>) => {
    onChange({
      ...draft,
      inputs: draft.inputs.map((p, j) => (j === i ? { ...p, ...updates } : p)),
    });
  };

  const outputs = nodeOutputPorts(draft);
  const updateOutput = (i: number, updates: Partial<PortDef>) => {
    onChange({
      ...draft,
      outputs: outputs.map((p, j) => (j === i ? { ...p, ...updates } : p)),
    });
  };

  const updateParam = (i: number, updates: Partial<ParamDef>) => {
    onChange({
      ...draft,
      params: (draft.params ?? []).map((p, j) => (j === i ? { ...p, ...updates } : p)),
    });
  };

  const availableNames = [
    ...draft.inputs.map(p => p.id),
    ...(draft.params ?? []).map(p => p.id),
  ].filter(Boolean);

  return (
    <ScrollView style={styles.form}>
      <Text style={styles.formLabel}>Type name</Text>
      <TextInput
        style={styles.input}
        value={draft.title}
        onChangeText={t => onChange({ ...draft, title: t })}
        placeholder="My Node Type"
        placeholderTextColor="#999"
      />

      <Text style={styles.formLabel}>Outputs</Text>
      {outputs.map((p, i) => (
        <View key={i} style={styles.listRow}>
          <TextInput
            style={[styles.input, styles.flexInput]}
            value={p.id}
            onChangeText={t => updateOutput(i, { id: t })}
            autoCapitalize="none"
            autoCorrect={false}
            placeholder="port id"
            placeholderTextColor="#999"
          />
          <TextInput
            style={[styles.input, styles.flexInput]}
            value={p.label ?? ''}
            onChangeText={t => updateOutput(i, { label: t })}
            placeholder="label (optional)"
            placeholderTextColor="#999"
          />
          <TouchableOpacity
            onPress={() => onChange({ ...draft, outputs: outputs.filter((_, j) => j !== i) })}
            hitSlop={8}
          >
            <Text style={styles.rowDelete}>✕</Text>
          </TouchableOpacity>
        </View>
      ))}
      <TouchableOpacity
        style={styles.addRowBtn}
        onPress={() =>
          onChange({ ...draft, outputs: [...outputs, { id: `out${outputs.length + 1}` }] })
        }
      >
        <Text style={styles.addRowBtnText}>+ Add output</Text>
      </TouchableOpacity>

      <Text style={styles.formLabel}>Inputs</Text>
      {draft.inputs.map((p, i) => (
        <View key={i} style={styles.listRow}>
          <TextInput
            style={[styles.input, styles.flexInput]}
            value={p.id}
            onChangeText={t => updateInput(i, { id: t })}
            autoCapitalize="none"
            autoCorrect={false}
            placeholder="port id"
            placeholderTextColor="#999"
          />
          <TextInput
            style={[styles.input, styles.flexInput]}
            value={p.label ?? ''}
            onChangeText={t => updateInput(i, { label: t })}
            placeholder="label (optional)"
            placeholderTextColor="#999"
          />
          <TouchableOpacity
            onPress={() =>
              onChange({ ...draft, inputs: draft.inputs.filter((_, j) => j !== i) })
            }
            hitSlop={8}
          >
            <Text style={styles.rowDelete}>✕</Text>
          </TouchableOpacity>
        </View>
      ))}
      <TouchableOpacity
        style={styles.addRowBtn}
        onPress={() =>
          onChange({ ...draft, inputs: [...draft.inputs, { id: `in${draft.inputs.length + 1}` }] })
        }
      >
        <Text style={styles.addRowBtnText}>+ Add input</Text>
      </TouchableOpacity>

      <Text style={styles.formLabel}>Parameters</Text>
      {(draft.params ?? []).map((p, i) => (
        <View key={i} style={styles.paramCard}>
          <View style={styles.listRow}>
            <TextInput
              style={[styles.input, styles.flexInput]}
              value={p.id}
              onChangeText={t => updateParam(i, { id: t })}
              autoCapitalize="none"
              autoCorrect={false}
              placeholder="param id"
              placeholderTextColor="#999"
            />
            <TouchableOpacity
              style={styles.typeCycler}
              onPress={() => {
                const idx = PARAM_TYPES.indexOf(p.type);
                updateParam(i, { type: PARAM_TYPES[(idx + 1) % PARAM_TYPES.length] });
              }}
            >
              <Text style={styles.typeCyclerText}>{p.type}</Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() =>
                onChange({ ...draft, params: (draft.params ?? []).filter((_, j) => j !== i) })
              }
              hitSlop={8}
            >
              <Text style={styles.rowDelete}>✕</Text>
            </TouchableOpacity>
          </View>
          <View style={styles.listRow}>
            <TextInput
              style={[styles.input, styles.flexInput]}
              value={p.label}
              onChangeText={t => updateParam(i, { label: t })}
              placeholder="label"
              placeholderTextColor="#999"
            />
            <TextInput
              style={[styles.input, styles.flexInput]}
              value={String(p.default ?? '')}
              onChangeText={t =>
                updateParam(i, {
                  default: p.type === 'number' ? parseFloat(t) || 0 : p.type === 'boolean' ? t === 'true' : t,
                })
              }
              placeholder="default"
              placeholderTextColor="#999"
              autoCapitalize="none"
              autoCorrect={false}
            />
          </View>
        </View>
      ))}
      <TouchableOpacity
        style={styles.addRowBtn}
        onPress={() =>
          onChange({
            ...draft,
            params: [
              ...(draft.params ?? []),
              { id: `p${(draft.params ?? []).length + 1}`, type: 'number', label: 'Value', default: 0 },
            ],
          })
        }
      >
        <Text style={styles.addRowBtnText}>+ Add parameter</Text>
      </TouchableOpacity>

      {outputs.length > 0 && (
        <>
          <Text style={styles.formLabel}>
            Expression (uses: {availableNames.join(', ') || 'nothing'})
          </Text>
          <TextInput
            style={[styles.input, styles.expressionInput]}
            value={draft.expression ?? ''}
            onChangeText={t => onChange({ ...draft, expression: t })}
            autoCapitalize="none"
            autoCorrect={false}
            placeholder="e.g. a * b + c"
            placeholderTextColor="#999"
          />
        </>
      )}

      <Text style={styles.formLabel}>Swift (used when exporting to Xcode later)</Text>
      <TextInput
        style={[styles.input, styles.expressionInput, styles.swiftInput]}
        value={draft.swift ?? ''}
        onChangeText={t => onChange({ ...draft, swift: t })}
        autoCapitalize="none"
        autoCorrect={false}
        multiline
        placeholder="e.g. a * b + c"
        placeholderTextColor="#999"
      />

      <View style={styles.formButtons}>
        <TouchableOpacity style={styles.saveBtn} onPress={onSave}>
          <Text style={styles.saveBtnText}>Save type</Text>
        </TouchableOpacity>
        {onDelete && (
          <TouchableOpacity style={styles.deleteBtn} onPress={onDelete}>
            <Text style={styles.deleteBtnText}>Delete</Text>
          </TouchableOpacity>
        )}
        <TouchableOpacity style={styles.cancelFormBtn} onPress={onCancel}>
          <Text style={styles.cancelFormBtnText}>Cancel</Text>
        </TouchableOpacity>
      </View>
    </ScrollView>
  );
};

const TypeEditorScreen: React.FC<NavigationProps> = ({ route }) => {
  const { projects, updateProject } = useProjects();
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);
  const [draft, setDraft] = useState<NodeKindDef | null>(null);
  const [draftIsNew, setDraftIsNew] = useState(false);
  const handledDeepLink = useRef<string | null>(null);

  const selectedProject = projects.find(p => p.id === selectedProjectId)
    ?? (projects.length > 0 ? projects[0] : undefined);
  const parsed = selectedProject ? parseGraphSchema(selectedProject.code ?? '') : null;
  const graph: GraphSchema | null = parsed?.schema ?? null;
  const customTypes = graph?.customTypes ?? [];

  // Deep link from the Node Lab inspector: open a specific type directly
  useEffect(() => {
    const params = route?.params as { editKind?: string; projectId?: string } | undefined;
    if (!params?.editKind || !graph || !selectedProject) return;
    const linkKey = `${selectedProject.id}:${params.editKind}`;
    if (handledDeepLink.current === linkKey) return;
    handledDeepLink.current = linkKey;

    if (params.projectId && params.projectId !== selectedProject.id) {
      setSelectedProjectId(params.projectId);
      return; // re-render with the right project, then open the type
    }
    const custom = (graph.customTypes ?? []).find(t => t.kind === params.editKind);
    if (custom) {
      setDraft(JSON.parse(JSON.stringify(custom)));
      setDraftIsNew(false);
      return;
    }
    const builtin = NODE_REGISTRY[params.editKind];
    if (builtin) {
      setDraft({
        ...JSON.parse(JSON.stringify(builtin)),
        kind: `custom_${uuid().slice(0, 8)}`,
        title: `${builtin.title} copy`,
        family: 'custom',
      });
      setDraftIsNew(true);
    }
  }, [route?.params, graph, selectedProject]);

  const persistTypes = (types: NodeKindDef[]) => {
    if (!graph || !selectedProject) return;
    updateProject(selectedProject.id, {
      code: JSON.stringify({ ...graph, customTypes: types }, null, 2),
    });
  };

  const validateDraft = (d: NodeKindDef): string | null => {
    if (!d.title.trim()) return 'Give the type a name';
    const ids = [...d.inputs.map(p => p.id), ...(d.params ?? []).map(p => p.id)];
    for (const id of ids) {
      if (!IDENT_RE.test(id)) return `"${id}" isn't a valid identifier (letters, digits, _; no spaces)`;
    }
    if (new Set(ids).size !== ids.length) return 'Input and parameter ids must be unique';
    if (nodeOutputPorts(d).length > 0) {
      if (!d.expression?.trim()) return 'Expression is required when the type has an output';
      const scope: Record<string, number> = {};
      d.inputs.forEach(p => { scope[p.id] = 1; });
      (d.params ?? []).forEach(p => {
        scope[p.id] = typeof p.default === 'number' ? p.default : 1;
      });
      try {
        evalExpression(d.expression, scope);
      } catch (e) {
        return `Expression error: ${e instanceof Error ? e.message : String(e)}`;
      }
    }
    return null;
  };

  const handleSave = () => {
    if (!draft) return;
    const problem = validateDraft(draft);
    if (problem) {
      Alert.alert('Cannot save type', problem);
      return;
    }
    const exists = customTypes.some(t => t.kind === draft.kind);
    persistTypes(
      exists
        ? customTypes.map(t => (t.kind === draft.kind ? draft : t))
        : [...customTypes, draft]
    );
    setDraft(null);
  };

  const handleDelete = () => {
    if (!draft || !graph) return;
    const usages = graph.nodes.filter(n => n.kind === draft.kind).length;
    Alert.alert(
      'Delete type',
      usages > 0
        ? `${usages} node(s) use this type; they will become unsupported. Delete anyway?`
        : 'Delete this type?',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: () => {
            persistTypes(customTypes.filter(t => t.kind !== draft.kind));
            setDraft(null);
          },
        },
      ]
    );
  };

  if (projects.length === 0) {
    return (
      <View style={styles.emptyContainer}>
        <Text style={styles.emptyText}>No projects available</Text>
        <Text style={styles.emptySubtext}>Create a project in the Projects tab first</Text>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <Text style={styles.headerTitle}>Type Editor</Text>
      </View>

      <View style={styles.projectSelector}>
        <Text style={styles.selectorLabel}>Project:</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false}>
          {projects.map(project => (
            <TouchableOpacity
              key={project.id}
              style={[
                styles.projectOption,
                selectedProject?.id === project.id && styles.projectOptionActive,
              ]}
              onPress={() => { setSelectedProjectId(project.id); setDraft(null); }}
            >
              <Text
                style={[
                  styles.projectOptionText,
                  selectedProject?.id === project.id && styles.projectOptionTextActive,
                ]}
              >
                {project.name}
              </Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
      </View>

      {selectedProject && !graph && (
        <View style={styles.emptyContainer}>
          <Text style={styles.emptySubtext}>
            "{selectedProject.name}" isn't a node graph. Convert it in the Node Lab tab first.
          </Text>
        </View>
      )}

      {graph && !draft && (
        <ScrollView style={styles.typeList}>
          <TouchableOpacity
            style={styles.newTypeBtn}
            onPress={() => { setDraft(newTypeDraft()); setDraftIsNew(true); }}
          >
            <Text style={styles.newTypeBtnText}>+ New node type</Text>
          </TouchableOpacity>

          <Text style={styles.sectionHeader}>Custom types</Text>
          {customTypes.length === 0 && (
            <Text style={styles.emptySubtext}>None yet — create one or duplicate a built-in</Text>
          )}
          {customTypes.map(t => (
            <TouchableOpacity
              key={t.kind}
              style={styles.typeRow}
              onPress={() => {
                setDraft(JSON.parse(JSON.stringify(t)));
                setDraftIsNew(false);
              }}
            >
              <View style={styles.flexInput}>
                <Text style={styles.typeRowTitle}>{t.title}</Text>
                <Text style={styles.typeRowMeta}>
                  {t.inputs.map(p => p.id).join(', ') || 'no inputs'}
                  {t.expression ? ` · ${t.expression}` : ''}
                </Text>
              </View>
              <Text style={styles.typeRowEdit}>Edit</Text>
            </TouchableOpacity>
          ))}

          <Text style={styles.sectionHeader}>Built-in types (duplicate to customize)</Text>
          {Object.values(NODE_REGISTRY).map(t => (
            <TouchableOpacity
              key={t.kind}
              style={styles.typeRow}
              onPress={() => {
                const copy: NodeKindDef = {
                  ...JSON.parse(JSON.stringify(t)),
                  kind: `custom_${uuid().slice(0, 8)}`,
                  title: `${t.title} copy`,
                  family: 'custom',
                  expression:
                    t.kind === 'add' ? 'a + b'
                    : t.kind === 'subtract' ? 'a - b'
                    : t.kind === 'multiply' ? 'a * b'
                    : t.kind === 'divide' ? 'a / b'
                    : t.kind === 'const' ? 'value'
                    : t.kind === 'output' ? 'v'
                    : undefined,
                };
                setDraft(copy);
                setDraftIsNew(true);
              }}
            >
              <View style={styles.flexInput}>
                <Text style={styles.typeRowTitle}>{t.title}</Text>
                <Text style={styles.typeRowMeta}>
                  {t.family} · {t.inputs.map(p => p.id).join(', ') || 'no inputs'}
                </Text>
              </View>
              <Text style={styles.typeRowEdit}>Duplicate</Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
      )}

      {graph && draft && (
        <TypeForm
          draft={draft}
          onChange={setDraft}
          onSave={handleSave}
          onDelete={draftIsNew ? null : handleDelete}
          onCancel={() => setDraft(null)}
        />
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f5f5f5' },
  emptyContainer: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 24 },
  emptyText: { fontSize: 16, fontWeight: '600', color: '#000', marginBottom: 8 },
  emptySubtext: { fontSize: 14, color: '#666', textAlign: 'center' },
  header: {
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 8,
    backgroundColor: '#fff',
    borderBottomWidth: 1,
    borderBottomColor: '#e0e0e0',
  },
  headerTitle: { fontSize: 28, fontWeight: 'bold', color: '#000' },
  projectSelector: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    backgroundColor: '#fff',
    borderBottomWidth: 1,
    borderBottomColor: '#e0e0e0',
  },
  selectorLabel: { fontSize: 12, fontWeight: '600', color: '#666', marginBottom: 6 },
  projectOption: {
    backgroundColor: '#f0f0f0',
    borderRadius: 6,
    paddingHorizontal: 12,
    paddingVertical: 6,
    marginRight: 8,
    borderWidth: 1,
    borderColor: '#ddd',
  },
  projectOptionActive: { backgroundColor: '#007AFF', borderColor: '#007AFF' },
  projectOptionText: { fontSize: 12, color: '#000' },
  projectOptionTextActive: { color: '#fff', fontWeight: '600' },
  typeList: { flex: 1, padding: 16 },
  newTypeBtn: {
    backgroundColor: '#007AFF',
    borderRadius: 8,
    paddingVertical: 12,
    alignItems: 'center',
    marginBottom: 16,
  },
  newTypeBtnText: { color: '#fff', fontSize: 15, fontWeight: '600' },
  sectionHeader: {
    fontSize: 13,
    fontWeight: '700',
    color: '#666',
    marginTop: 8,
    marginBottom: 8,
    textTransform: 'uppercase',
  },
  typeRow: {
    backgroundColor: '#fff',
    borderRadius: 8,
    padding: 12,
    marginBottom: 8,
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#e0e0e0',
  },
  typeRowTitle: { fontSize: 14, fontWeight: '600', color: '#000' },
  typeRowMeta: { fontSize: 12, color: '#666', marginTop: 2, fontFamily: 'Courier New' },
  typeRowEdit: { fontSize: 13, color: '#007AFF', fontWeight: '600', marginLeft: 8 },
  form: { flex: 1, padding: 16 },
  formLabel: { fontSize: 12, fontWeight: '600', color: '#666', marginBottom: 6, marginTop: 8 },
  input: {
    backgroundColor: '#fff',
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#ddd',
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 14,
    color: '#000',
    marginBottom: 8,
  },
  expressionInput: { fontFamily: 'Courier New' },
  swiftInput: { minHeight: 72, textAlignVertical: 'top' },
  listRow: { flexDirection: 'row', alignItems: 'center' },
  flexInput: { flex: 1, marginRight: 8 },
  rowDelete: { fontSize: 13, color: '#FF3B30', fontWeight: '700', padding: 4 },
  paramCard: {
    backgroundColor: '#fff',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#e0e0e0',
    padding: 8,
    marginBottom: 8,
  },
  typeCycler: {
    backgroundColor: '#eef2f7',
    borderRadius: 6,
    paddingHorizontal: 10,
    paddingVertical: 8,
    marginRight: 8,
  },
  typeCyclerText: { fontSize: 12, fontWeight: '600', color: '#333' },
  addRowBtn: {
    alignSelf: 'flex-start',
    paddingVertical: 6,
    paddingHorizontal: 4,
    marginBottom: 8,
  },
  addRowBtnText: { color: '#007AFF', fontSize: 13, fontWeight: '600' },
  formButtons: { flexDirection: 'row', marginTop: 12, marginBottom: 40 },
  saveBtn: {
    backgroundColor: '#007AFF',
    borderRadius: 8,
    paddingHorizontal: 20,
    paddingVertical: 10,
    marginRight: 8,
  },
  saveBtnText: { color: '#fff', fontSize: 14, fontWeight: '600' },
  deleteBtn: {
    backgroundColor: '#FF3B30',
    borderRadius: 8,
    paddingHorizontal: 20,
    paddingVertical: 10,
    marginRight: 8,
  },
  deleteBtnText: { color: '#fff', fontSize: 14, fontWeight: '600' },
  cancelFormBtn: {
    backgroundColor: '#fff',
    borderWidth: 1,
    borderColor: '#007AFF',
    borderRadius: 8,
    paddingHorizontal: 20,
    paddingVertical: 10,
  },
  cancelFormBtnText: { color: '#007AFF', fontSize: 14, fontWeight: '600' },
});

export default TypeEditorScreen;

import React, { useMemo, useState } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ScrollView,
  StyleSheet,
} from 'react-native';
import {
  AppSchema,
  AppScreen,
  AppComponent,
  AppAction,
  interpolate,
} from '../schema/appSchema';

interface AppRuntimeProps {
  schema: AppSchema;
}

/**
 * Runs an ipc-app@1 schema live: maintains the app's state object and an
 * internal navigation stack, and renders the current screen's components.
 */
const AppRuntime: React.FC<AppRuntimeProps> = ({ schema }) => {
  const initialState = useMemo(() => ({ ...(schema.state ?? {}) }), [schema]);
  const [state, setState] = useState<Record<string, unknown>>(initialState);
  const [stack, setStack] = useState<string[]>([schema.initialScreen]);

  const currentScreenId = stack[stack.length - 1];
  const screen: AppScreen | undefined = schema.screens.find(s => s.id === currentScreenId)
    ?? schema.screens.find(s => s.id === schema.initialScreen)
    ?? schema.screens[0];

  const applyAction = (action: AppAction) => {
    switch (action.op) {
      case 'navigate': {
        const target = action.screen ?? '';
        if (schema.screens.some(s => s.id === target)) {
          setStack(prev => [...prev, target]);
        }
        return;
      }
      case 'back': {
        setStack(prev => (prev.length > 1 ? prev.slice(0, -1) : prev));
        return;
      }
      case 'set': {
        const key = action.key ?? '';
        const value =
          typeof action.value === 'string' ? interpolate(action.value, state) : action.value;
        setState(prev => ({ ...prev, [key]: value }));
        return;
      }
      case 'increment':
      case 'decrement': {
        const key = action.key ?? '';
        const delta = action.op === 'increment' ? 1 : -1;
        setState(prev => {
          const cur = typeof prev[key] === 'number' ? (prev[key] as number) : 0;
          return { ...prev, [key]: cur + delta };
        });
        return;
      }
      case 'toggle': {
        const key = action.key ?? '';
        setState(prev => ({ ...prev, [key]: !prev[key] }));
        return;
      }
      case 'append': {
        const key = action.key ?? '';
        const value =
          typeof action.value === 'string' ? interpolate(action.value, state) : action.value;
        setState(prev => {
          const cur = Array.isArray(prev[key]) ? (prev[key] as unknown[]) : [];
          return { ...prev, [key]: [...cur, value] };
        });
        return;
      }
      case 'clear': {
        const key = action.key ?? '';
        setState(prev => ({ ...prev, [key]: Array.isArray(prev[key]) ? [] : '' }));
        return;
      }
    }
  };

  const renderComponent = (component: AppComponent, index: number) => {
    const key = `${screen.id}:${index}`;
    switch (component.type) {
      case 'text': {
        const styleName = component.style ?? 'body';
        return (
          <Text key={key} style={[styles.textBase, textStyles[styleName]]}>
            {interpolate(component.value ?? '', state)}
          </Text>
        );
      }
      case 'button': {
        const variant = component.variant ?? 'primary';
        return (
          <TouchableOpacity
            key={key}
            style={[styles.button, buttonStyles[variant]]}
            onPress={() => (component.actions ?? []).forEach(applyAction)}
          >
            <Text style={[styles.buttonText, buttonTextStyles[variant]]}>
              {interpolate(component.title ?? '', state)}
            </Text>
          </TouchableOpacity>
        );
      }
      case 'input': {
        const bind = component.bind ?? '';
        return (
          <TextInput
            key={key}
            style={styles.input}
            value={typeof state[bind] === 'string' ? (state[bind] as string) : ''}
            onChangeText={text => setState(prev => ({ ...prev, [bind]: text }))}
            placeholder={component.placeholder}
            placeholderTextColor="#999"
          />
        );
      }
      case 'list': {
        const bind = component.bind ?? '';
        const items = Array.isArray(state[bind]) ? (state[bind] as unknown[]) : [];
        if (items.length === 0) {
          return (
            <Text key={key} style={styles.listEmpty}>
              (empty list)
            </Text>
          );
        }
        return (
          <View key={key} style={styles.list}>
            {items.map((item, i) => (
              <View key={`${key}:${i}`} style={styles.listRow}>
                <Text style={styles.listRowText}>{String(item)}</Text>
              </View>
            ))}
          </View>
        );
      }
      case 'spacer':
        return <View key={key} style={styles.spacer} />;
      case 'divider':
        return <View key={key} style={styles.divider} />;
      default:
        return null;
    }
  };

  return (
    <View style={styles.container}>
      <View style={styles.navBar}>
        {stack.length > 1 ? (
          <TouchableOpacity onPress={() => applyAction({ op: 'back' })} style={styles.navBack}>
            <Text style={styles.navBackText}>‹ Back</Text>
          </TouchableOpacity>
        ) : (
          <View style={styles.navBack} />
        )}
        <Text style={styles.navTitle} numberOfLines={1}>
          {screen.title ?? screen.id}
        </Text>
        <View style={styles.navBack} />
      </View>
      <ScrollView style={styles.content} contentContainerStyle={styles.contentContainer}>
        {screen.children.map(renderComponent)}
      </ScrollView>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#fff',
  },
  navBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 8,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#e0e0e0',
    backgroundColor: '#f9f9f9',
  },
  navBack: {
    width: 64,
  },
  navBackText: {
    color: '#007AFF',
    fontSize: 15,
  },
  navTitle: {
    fontSize: 15,
    fontWeight: '600',
    color: '#000',
    flex: 1,
    textAlign: 'center',
  },
  content: {
    flex: 1,
  },
  contentContainer: {
    padding: 16,
  },
  textBase: {
    color: '#000',
    marginBottom: 8,
  },
  button: {
    borderRadius: 8,
    paddingVertical: 10,
    alignItems: 'center',
    marginVertical: 4,
  },
  buttonText: {
    fontSize: 14,
    fontWeight: '600',
  },
  input: {
    backgroundColor: '#f0f0f0',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    fontSize: 14,
    color: '#000',
    marginVertical: 4,
  },
  list: {
    marginVertical: 4,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#e0e0e0',
    overflow: 'hidden',
  },
  listRow: {
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#f0f0f0',
    backgroundColor: '#fff',
  },
  listRowText: {
    fontSize: 14,
    color: '#000',
  },
  listEmpty: {
    fontSize: 13,
    color: '#999',
    fontStyle: 'italic',
    marginVertical: 4,
  },
  spacer: {
    height: 16,
  },
  divider: {
    height: 1,
    backgroundColor: '#e0e0e0',
    marginVertical: 8,
  },
});

const textStyles = StyleSheet.create({
  title: { fontSize: 24, fontWeight: '700' },
  subtitle: { fontSize: 18, fontWeight: '600' },
  body: { fontSize: 14, fontWeight: '400' },
  caption: { fontSize: 12, fontWeight: '400', color: '#666' },
});

const buttonStyles = StyleSheet.create({
  primary: { backgroundColor: '#007AFF' },
  secondary: { backgroundColor: '#fff', borderWidth: 1, borderColor: '#007AFF' },
  destructive: { backgroundColor: '#FF3B30' },
});

const buttonTextStyles = StyleSheet.create({
  primary: { color: '#fff' },
  secondary: { color: '#007AFF' },
  destructive: { color: '#fff' },
});

export default AppRuntime;

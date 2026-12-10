/**
 * Public surface of the app shell for other modules (the editor tools in src/editor).
 * Import from '@/app' only; nothing outside src/app should reach into its folders.
 * Keep this free of screens and of the mock services so importing it never drags the
 * shell (or test doubles) into another chunk.
 */
export type { EditorHostProps, WorkshopHandoff, LabHandoff, ReferenceHandoff } from './hostTypes';
export type { LabServices, LiveSession } from './services/LabServices';
export type { Route, RouteName } from './router';
export { useLab } from './state/labStore';
export { startExperiment } from './state/labActions';
export { getDb } from './state/persistence';
export { Icon, type IconName } from './components/Icon';
export { Switch, Segmented, Tabs, TabPanel } from './components/controls';
export { useFocusTrap, focusables } from './components/focusTrap';

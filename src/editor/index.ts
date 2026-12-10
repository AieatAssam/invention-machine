/**
 * Authoring tools: the visual Challenge Editor (#/editor) and the Invention
 * Workshop (#/workshop). Lazily loaded by src/app/screens/ExternalModule.tsx.
 */
import './editor.css';

export { ChallengeEditor } from './challenge/ChallengeEditor';
export { Workshop } from './workshop/Workshop';
export { openInWorkshop, consumeLabHandoff, consumeWorkshopHandoff, useEditorHandoff } from './shared/handoff';
export type { WorkshopHandoff, LabHandoff, ReferenceHandoff } from './shared/handoff';
export { useEditor } from './challenge/store';
export { useWorkshop } from './workshop/store';

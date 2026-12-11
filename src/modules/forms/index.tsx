import { ClipboardList } from 'lucide-react';
import type { AppModule } from '../types';
import { FormResponses } from './FormResponses';
import { FormsPage } from './FormsPage';
import { FormEditor } from './FormEditor';
import { FormOperations } from './FormOperations';

export const formsModule: AppModule = {
  id: 'forms',
  label: 'Forms',
  icon: ClipboardList,
  navItem: { path: '/forms/responses', label: 'Forms', icon: ClipboardList, tab: false },
  routes: [
    { path: 'forms/responses', element: <FormResponses /> },
    { path: 'forms', element: <FormOperations /> },
    { path: 'forms/:boardId/operations', element: <FormOperations /> },
    { path: 'forms/:boardId/:formId/operations', element: <FormOperations /> },
    { path: 'forms/:boardId', element: <FormsPage /> },
    { path: 'forms/:boardId/:formId', element: <FormEditor /> },
  ],
  collections: ['forms'],
};

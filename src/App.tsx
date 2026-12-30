type AuthSelectionSource = 'auto' | 'manual' | null;
import { ChangeEvent, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import Papa from 'papaparse';
import type {
  AuthorizationScheme,
  BatchEndpointConfiguration,
  BatchHistorySummary,
  BatchRequestEntry,
  BodyMode,
  DispatchResult,
  FavoriteBaseEndpointEntry,
  FavoriteCommandEntry,
  FavoriteEndpointEntry,
  FavoriteEnvironment,
  FavoriteRequestEntry,
  HttpMethod,
  ImportedRow,
  PostRequestPayload,
  RequestHistoryEntry,
  RequestPreview,
  SecretDescriptor,
  SecretScope,
} from './types';
import {
  APP_LANGUAGE_PREF_STORAGE_KEY,
  applyTranslationsToMutation,
  applyTranslationsToSubtree,
  getLanguageOptionLabel,
  getTranslatedThemePaletteLabel,
  listSupportedLanguages,
  resolveInitialLanguage,
  translateUiText,
  type AppLanguage,
} from './i18n';

const defaultHeaders = JSON.stringify(
  {},
  null,
  2,
);
const defaultQuery = JSON.stringify(
  {},
  null,
  2,
);
const defaultBodyTemplate = JSON.stringify(
  {},
  null,
  2,
);

const exactPlaceholderPattern = /^\s*{{\s*([^{}]+?)\s*}}\s*$/;
const genericPlaceholderPattern = /{{\s*([^{}]+?)\s*}}/g;
const TLS_PREF_STORAGE_KEY = 'postais.allowInsecureTls';
const TIMEOUT_PREF_STORAGE_KEY = 'postais.timeoutMs';
const THEME_PREF_STORAGE_KEY = 'postais.theme';
const THEME_PALETTE_PREF_STORAGE_KEY = 'postais.themePalette';
const METHOD_PREF_STORAGE_KEY = 'postais.method';
const FAVORITE_ENV_PREF_STORAGE_KEY = 'postais.favoriteEnvironment';
const AUTHORIZATION_SCHEME_PREF_STORAGE_KEY = 'postais.authorizationScheme';
const BASIC_AUTH_USERNAME_PREF_STORAGE_KEY = 'postais.basicAuthUsernameSecretKey';
const BASIC_AUTH_PASSWORD_PREF_STORAGE_KEY = 'postais.basicAuthPasswordSecretKey';
const REQUEST_HISTORY_STORAGE_KEY = 'postais.requestHistory.v1';
const FAVORITE_ENDPOINTS_STORAGE_KEY = 'postais.favoriteEndpoints.v1';
const FAVORITE_BASE_ENDPOINTS_STORAGE_KEY = 'postais.favoriteBaseEndpoints.v1';
const FAVORITE_COMMANDS_STORAGE_KEY = 'postais.favoriteCommands.v1';
const FAVORITE_ENDPOINT_ENV_MIGRATION_KEY = 'postais.favoriteEndpointEnvironmentMigration.v1';
const FAVORITE_REQUESTS_STORAGE_KEY = 'postais.favoriteRequests.v1';
const SHOW_COMPOSER_FAVORITES_LIST_PREF_STORAGE_KEY = 'postais.showComposerFavoritesList';
const AUTO_COLLAPSE_ENDPOINTS_PREF_STORAGE_KEY = 'postais.autoCollapseEndpoints';
const AUTO_COLLAPSE_ENDPOINTS_LIMIT_PREF_STORAGE_KEY = 'postais.autoCollapseEndpointsLimit';
const BASIC_METHOD_FILTER_PREF_STORAGE_KEY = 'postais.basicMethodFilter';
const DEFAULT_SAFETY_CHECKS_ENABLED_PREF_KEY = 'postais.defaultSafetyChecksEnabled';
const DEFAULT_SAFETY_CHECK_METHODS_PREF_KEY = 'postais.defaultSafetyCheckMethods';
const AUTO_EXPAND_RESULTS_PREF_STORAGE_KEY = 'postais.autoExpandResults';
const AUTO_EXPAND_RESULTS_LIMIT_PREF_STORAGE_KEY = 'postais.autoExpandResultsLimit';
const MAX_REQUEST_HISTORY_ENTRIES = 150;
const MAX_HISTORY_SCRIPT_OUTPUT_SIZE = 1048576;
const MAX_BATCH_SUMMARY_SIZE = 2097152;
const HISTORY_SCRIPT_CACHE_HOURS_PREF_STORAGE_KEY = 'postais.historyScriptCacheHours';
const DEFAULT_HISTORY_SCRIPT_CACHE_HOURS = 24;
const MAX_FAVORITE_NAME_LENGTH = 50;
const MAX_REST_DESCRIPTION_LENGTH = 50;
const MAX_RESPONSE_PREVIEW_LINES = 50;
const POST_RESPONSE_BLOCKED_PATTERNS: ReadonlyArray<{ pattern: RegExp; reason: string }> = [
  { pattern: /\b(?:window|document|globalThis|global|self)\b/i, reason: 'No se permite acceder al DOM ni al contexto global.' },
  { pattern: /\b(?:Function|eval)\b/i, reason: 'No se permite ejecutar codigo dinamico dentro del script.' },
  { pattern: /\b(?:fetch|XMLHttpRequest|WebSocket|EventSource|importScripts)\b/i, reason: 'No se permiten llamadas de red desde el script.' },
  { pattern: /\b(?:localStorage|sessionStorage|indexedDB|caches)\b/i, reason: 'No se permite acceder al almacenamiento del navegador.' },
  { pattern: /\b(?:setTimeout|setInterval|requestAnimationFrame)\b/i, reason: 'No se permiten temporizadores en el script post-respuesta.' },
];

type TemplateMode = 'keep-secret-placeholders' | 'mask-secrets';
type AppSection = 'composer' | 'history' | 'favorites';
type ScrollRequest =
  | { kind: 'top' | 'list' | 'replaced' | 'grouped' }
  | { kind: 'restore' | 'anchor'; top: number }
  | { kind: 'tuple'; index: number };
type InterfaceMode = 'basic' | 'advanced';
const HTTP_METHOD_ORDER: HttpMethod[] = ['GET', 'POST', 'PATCH', 'PUT', 'DELETE'];
type ThemePaletteId = 'default' | 'slate-mint' | 'sand-teal' | 'mono-blue' | 'nocturno';

function isThemePaletteId(value: string | null): value is ThemePaletteId {
  return value === 'default' || value === 'slate-mint' || value === 'sand-teal' || value === 'mono-blue' || value === 'nocturno';
}

const THEME_PALETTE_OPTIONS: Array<{ id: ThemePaletteId; label: string; description: string }> = [
  {
    id: 'default',
    label: 'Por defecto',
    description: 'Paleta actual de PostAIS con variantes clara y oscura.',
  },
  {
    id: 'slate-mint',
    label: 'Slate Mint',
    description: 'Base gris pizarra con acentos menta, legibilidad alta en claro y oscuro.',
  },
  {
    id: 'sand-teal',
    label: 'Sand Teal',
    description: 'Claro arena con acentos teal y oscuro grafito calido.',
  },
  {
    id: 'mono-blue',
    label: 'Mono Blue',
    description: 'Escala azul monocromatica, enfoque tecnico y contraste consistente.',
  },
  {
    id: 'nocturno',
    label: 'Nocturno',
    description: 'Tema calido con tonos amarillos y rojizos para reducir luz azul, con alto contraste.',
  },
];

interface PostResponseScriptContext {
  meta: {
    method: HttpMethod;
    status: number;
    statusText: string;
    finalUrl: string;
    durationMs: number;
    ok: boolean;
    errorDetail: string | null;
  };
  headers: Record<string, string>;
  body: unknown;
}

interface ConfirmDialogState {
  title: string;
  description: string;
  detailLines: string[];
  confirmLabel: string;
  sessionKey?: string;
  requiredConfirmation?: string;
}

interface FavoriteRequestsExportFile {
  schema: 'postais.favoriteRequests.v1';
  exportedAt: string;
  items: FavoriteRequestEntry[];
}

interface FavoriteEndpointsExportFile {
  schema: 'postais.favoriteBaseEndpoints.v1' | 'postais.favoriteEndpoints.v2';
  exportedAt: string;
  items?: FavoriteBaseEndpointEntry[];
  favoriteEndpoints?: FavoriteEndpointEntry[];
}

interface FavoriteCommandsExportFile {
  schema: 'postais.favoriteCommands.v1';
  exportedAt: string;
  items: FavoriteCommandEntry[];
}

interface FavoriteBaseEndpointDraftState {
  name: string;
  baseUrl: string;
  description: string;
  environment: FavoriteEnvironment;
}

interface FavoriteCommandDraftState {
  name: string;
  command: string;
  description: string;
  method: HttpMethod;
  defaultRawBody: string;
  postResponseScript: string;
}

interface DescriptionDialogState {
  favoriteId: string;
  currentValue: string;
  title: string;
}

interface PathTreeNode {
  key: string;
  label: string;
  value?: unknown;
  fullPath: string;
  isLeaf: boolean;
  children?: PathTreeNode[];
  expanded?: boolean;
}

interface SampleScriptDialogState {
  mode: 'create' | 'edit';
  commandId: string;
  commandLabel: string;
  suggestedPaths: string[];
  selectedPaths: string[];
  preservedColumnNames: Record<string, string>;
  context: PostResponseScriptContext;
  searchFilter?: string;
  pathTreeNodes?: PathTreeNode[];
  expandedNodes?: Set<string>;
}

interface PostResponseTableFilterState {
  columnKey: string;
  value: string;
}

interface PostResponseTableSortState {
  columnKey: string;
  direction: 'asc' | 'desc';
}

type PreflightTone = 'success' | 'warning' | 'error';

interface PreflightStatusSummary {
  tone: PreflightTone;
  label: string;
  helperText: string;
  blockingIssues: string[];
  warningIssues: string[];
}

interface EndpointParamRelationDraft {
  id: string;
  sourceToken: string;
  targetToken: string;
}

interface EndpointParamGroupDialogState {
  targetMethod: 'GET' | 'POST';
  tupleIndex: number;
  tupleId: string;
  endpoint: string;
  tokens: string[];
  mode: 'single' | 'relations';
  selectedToken: string;
  blockText: string;
  tokenBlocks: Record<string, string>;
  relations: EndpointParamRelationDraft[];
}

interface ResultDetailsContextMenuState {
  x: number;
  y: number;
  detailsElement: HTMLDetailsElement;
  isExpanded: boolean;
}

interface PostmanHeader {
  key?: string;
  value?: string;
}

interface PostmanQueryParam {
  key?: string;
  value?: string;
}

interface PostmanUrlDefinition {
  raw?: string;
  protocol?: string;
  host?: string[];
  path?: string[];
  query?: PostmanQueryParam[];
}

interface PostmanBodyDefinition {
  mode?: string;
  raw?: string;
}

interface PostmanRequestDefinition {
  method?: string;
  header?: PostmanHeader[];
  body?: PostmanBodyDefinition;
  url?: string | PostmanUrlDefinition;
}

interface PostmanCollectionItem {
  name?: string;
  item?: PostmanCollectionItem[];
  request?: PostmanRequestDefinition;
}

interface PostmanCollectionDefinition {
  info?: {
    name?: string;
    schema?: string;
  };
  item?: PostmanCollectionItem[];
}

function formatJson(value: unknown): string {
  return JSON.stringify(value, null, 2);
}

function getResponseDetailsText(result: DispatchResult): string {
  return formatJson({
    finalUrl: result.finalUrl,
    headers: result.responseHeaders,
    body: result.responseBody,
    errorDetail: result.errorDetail,
  });
}

function buildResultClipboardText(result: DispatchResult, indexLabel?: string): string {
  return [
    ...(indexLabel ? [indexLabel] : []),
    `method=${result.method}`,
    `status=${result.status} ${result.statusText}`,
    `durationMs=${result.durationMs}`,
    `Date: ${formatHistoryDate(result.receivedAt ?? new Date().toISOString())}`,
    'Response:',
    getResponseDetailsText(result),
  ].join('\n');
}

function countTextLines(value: string): number {
  return value === '' ? 0 : value.split(/\r?\n/).length;
}

function trimTextToLines(value: string, maxLines: number): string {
  return value.split(/\r?\n/).slice(0, maxLines).join('\n');
}

function getValueAtPath(source: unknown, path: string): unknown {
  if (!path.trim()) {
    return source;
  }

  const normalized = path.replace(/\[(\d+)\]/g, '.$1');
  const segments = normalized.split('.').filter(Boolean);

  return segments.reduce<unknown>((current, segment) => {
    if (Array.isArray(current)) {
      const index = Number(segment);
      if (!Number.isInteger(index) || index < 0 || index >= current.length) {
        return undefined;
      }

      return current[index];
    }

    if (!isRecord(current)) {
      return undefined;
    }

    return current[segment];
  }, source);
}

function collectResponsePaths(source: unknown, maxPaths = 60, maxDepth = 6): string[] {
  const paths: string[] = [];

  function walk(node: unknown, prefix: string, depth: number) {
    if (paths.length >= maxPaths || depth > maxDepth) {
      return;
    }

    if (Array.isArray(node)) {
      if (node.length === 0 && prefix) {
        paths.push(prefix);
        return;
      }

      node.slice(0, 2).forEach((item, index) => {
        const nextPrefix = prefix ? `${prefix}[${index}]` : `[${index}]`;
        walk(item, nextPrefix, depth + 1);
      });
      return;
    }

    if (isRecord(node)) {
      const entries = Object.entries(node);
      if (entries.length === 0 && prefix) {
        paths.push(prefix);
        return;
      }

      entries.forEach(([key, value]) => {
        const nextPrefix = prefix ? `${prefix}.${key}` : key;
        
        // Siempre agregar el path del nivel actual
        paths.push(nextPrefix);
        
        // Recursivamente explorar objetos y arrays
        if (isRecord(value) || Array.isArray(value)) {
          walk(value, nextPrefix, depth + 1);
        }
      });
      return;
    }

    if (prefix) {
      paths.push(prefix);
    }
  }

  walk(source, '', 0);
  return Array.from(new Set(paths)).sort();
}

function buildPostResponseContext(result: DispatchResult): PostResponseScriptContext {
  return {
    meta: {
      method: result.method,
      status: result.status,
      statusText: result.statusText,
      finalUrl: result.finalUrl,
      durationMs: result.durationMs,
      ok: result.ok,
      errorDetail: result.errorDetail,
    },
    headers: result.responseHeaders,
    body: result.responseBody,
  };
}

function isRootArrayBody(body: unknown): boolean {
  return Array.isArray(body) && body.length > 0;
}

function normalizePathForArrayItem(path: string): string {
  return path.replace(/^(\[\d+\])+\./g, '').replace(/\[(\d+)\]/g, '.$1');
}

function getIntermediatePaths(paths: string[]): string[] {
  // Extract all intermediate paths from a list of full paths
  // E.g., from 'body.a.b.c' extract 'body', 'body.a', 'body.a.b'
  // Correctly handles bracket notation like 'body.[*].a' → 'body', 'body.[*]'
  const intermediates = new Set<string>();
  
  paths.forEach((path) => {
    // Split by dots but preserve bracket notation attached to parts
    const parts = path.split('.').filter(Boolean);
    let current = '';
    
    // Generate all parent paths (not including the full path itself)
    for (let i = 0; i < parts.length - 1; i++) {
      const part = parts[i];
      
      if (current === '') {
        current = part;
      } else if (part.startsWith('[')) {
        // Bracket notation needs a dot before it
        current += '.' + part;
      } else {
        current += '.' + part;
      }
      
      intermediates.add(current);
    }
  });
  
  return Array.from(intermediates);
}



function createPostResponseSuggestedPaths(context: PostResponseScriptContext): string[] {
  const metaPaths = [
    'meta.status',
    'meta.statusText',
    'meta.finalUrl',
    'meta.durationMs',
    'meta.ok',
    'meta.errorDetail',
  ];
  const headerPaths = collectResponsePaths(context.headers, 50, 5).map((path) => `headers.${path}`);
  
  let bodyPaths: string[] = [];
  if (isRootArrayBody(context.body)) {
    const firstItem = (context.body as unknown[])[0];
    bodyPaths = collectResponsePaths(firstItem, 100, 7).map((path) => `body.[*].${normalizePathForArrayItem(path)}`);
  } else if (typeof context.body === 'string' && context.body.trim().length > 0) {
    // Plain-text body: expose only the root path so the user can select it and trigger the text parser
    bodyPaths = ['body'];
  } else {
    bodyPaths = collectResponsePaths(context.body, 100, 7).map((path) => `body.${path}`);
  }

  // Include root nodes and intermediate paths
  const rootPaths = ['meta', 'headers', 'body'];
  const allPaths = [...metaPaths, ...headerPaths, ...bodyPaths];
  const intermediatePaths = getIntermediatePaths(allPaths);
  
  return Array.from(new Set([...rootPaths, ...allPaths, ...intermediatePaths]));
}

function getColumnKeyForSelectedPath(path: string): string {
  return path.startsWith('body.[*].') ? path.slice('body.[*].'.length) : path;
}

function extractScriptColumnNames(script: string): Record<string, string> {
  const match = script.match(/columnNames:\s*(\{[\s\S]*?\})\s*,/);
  if (!match) {
    return {};
  }

  try {
    const parsed = JSON.parse(match[1]);
    if (!isRecord(parsed)) {
      return {};
    }

    return Object.fromEntries(
      Object.entries(parsed).filter((entry): entry is [string, string] => typeof entry[1] === 'string'),
    );
  } catch {
    return {};
  }
}

function extractSelectedPathsFromScript(script: string, fallbackSuggestedPaths: string[]): string[] {
  const selectedPathsMatch = script.match(/selectedPaths:\s*\[([\s\S]*?)\]/);
  if (selectedPathsMatch) {
    const matches = [...selectedPathsMatch[1].matchAll(/"([^"]+)"/g)].map((match) => match[1]);
    const unique = Array.from(new Set(matches));
    if (unique.length > 0) {
      return unique;
    }
  }

  const rowMapMatch = script.match(/map\(item\s*=>\s*\(\{([\s\S]*?)\}\)\)/);
  if (rowMapMatch) {
    const keys = [...rowMapMatch[1].matchAll(/"([^"]+)"\s*:/g)].map((match) => match[1]);
    const normalized = keys.map((key) => {
      if (key.startsWith('meta.') || key.startsWith('headers.') || key.startsWith('body.')) {
        return key;
      }

      return `body.[*].${key}`;
    });
    const unique = Array.from(new Set(normalized));
    if (unique.length > 0) {
      return unique;
    }
  }

  return fallbackSuggestedPaths.slice(0, 8);
}

function extractColumnOrderFromScript(script: string): string[] {
  const columnOrderMatch = script.match(/columnOrder:\s*\[([\s\S]*?)\]/);
  if (columnOrderMatch) {
    const matches = [...columnOrderMatch[1].matchAll(/"([^"]+)"/g)].map((match) => match[1]);
    if (matches.length > 0) {
      return matches;
    }
  }

  return [];
}

function buildPathTree(paths: string[], context: PostResponseScriptContext): PathTreeNode[] {
  const root: PathTreeNode[] = [];
  const nodeMap = new Map<string, PathTreeNode>();

  // Determine if we're dealing with array body
  const isArrayBody = Array.isArray(context.body) && context.body.length > 0;
  const firstArrayItem: unknown = isArrayBody ? (context.body as unknown[])[0] : null;

  // First pass: create all nodes from the exact paths provided
  paths.forEach((fullPath) => {
    if (!nodeMap.has(fullPath)) {
      let value: unknown;
      
      // For array body paths, extract from first element
      if (fullPath.startsWith('body.[*].')) {
        const innerPath = fullPath.replace('body.[*].', '');
        value = firstArrayItem ? getValueAtPath(firstArrayItem, innerPath) : undefined;
      } else if (fullPath.startsWith('body.')) {
        const innerPath = fullPath.replace('body.', '');
        value = getValueAtPath(context.body, innerPath);
      } else {
        value = getValueAtPath(context.body, fullPath);
      }
      
      const parts = fullPath.split(/[\.\[\]]/).filter(Boolean);
      const label = parts[parts.length - 1];
      
      nodeMap.set(fullPath, {
        key: fullPath,
        label,
        value,
        fullPath,
        isLeaf: true,
        children: [],
      });
    }
  });

  // Third pass: build parent-child relationships
  const sortedPaths = Array.from(nodeMap.keys()).sort();
  
  sortedPaths.forEach((fullPath) => {
    const node = nodeMap.get(fullPath)!;
    const parts = fullPath.split(/[\.\[\]]/).filter(Boolean);
    
    if (parts.length === 1) {
      // Root level
      root.push(node);
    } else {
      // Find parent by looking for the longest matching prefix in nodeMap
      let parentPath: string | null = null;
      
      // Try to find parent by checking if paths start with this and are one level deeper
      for (let i = fullPath.length - 1; i > 0; i--) {
        const candidate = fullPath.substring(0, i);
        
        // Check if this candidate looks like a valid parent path
        // (ends with . or ], not in the middle of a path segment)
        if ((fullPath[i] === '.' || fullPath[i] === ']') && nodeMap.has(candidate)) {
          parentPath = candidate;
          break;
        }
      }
      
      if (parentPath) {
        const parent = nodeMap.get(parentPath);
        if (parent) {
          parent.isLeaf = false;
          if (!parent.children) parent.children = [];
          if (!parent.children.find((c) => c.fullPath === fullPath)) {
            parent.children.push(node);
          }
        }
      }
    }
  });

  return root;
}

function filterPathTree(nodes: PathTreeNode[], searchTerm: string): PathTreeNode[] {
  if (!searchTerm) return nodes;

  const lowerSearch = searchTerm.toLowerCase();
  
  return nodes
    .map((node) => ({
      ...node,
      children: node.children ? filterPathTree(node.children, searchTerm) : [],
      expanded: true, // Auto-expand when searching
    }))
    .filter((node) => node.label.toLowerCase().includes(lowerSearch) || (node.children && node.children.length > 0));
}

function createPostResponseSampleScript(
  paths: string[],
  columnNames: Record<string, string> = {},
  context?: PostResponseScriptContext,
): string {
  const serializedColumnNames = JSON.stringify(columnNames);
  const isArrayIteration = paths.some((path) => path.includes('[*]'));
  const hasBodySelection = paths.some((path) => path === 'body' || path.startsWith('body.'));

  const toItemAccessor = (path: string): string => {
    const parts = path.split(/[\.\[\]]/).filter(Boolean);
    let accessor = '';
    for (let i = 0; i < parts.length; i += 1) {
      if (i === 0) {
        accessor = `item?.${parts[i]}`;
      } else {
        accessor += /^\d+$/.test(parts[i]) ? `?.[${parts[i]}]` : `?.${parts[i]}`;
      }
    }

    return accessor;
  };

  const nestedArraySelections = context
    ? paths.filter((path) => path.startsWith('body.') && Array.isArray(getValueAtPath(context.body, path.slice('body.'.length))))
    : [];

  if (!isArrayIteration && nestedArraySelections.length > 0 && context) {
    const arrayPath = nestedArraySelections.sort((left, right) => right.length - left.length)[0];
    const relativeArrayPath = arrayPath.slice('body.'.length);
    const arrayValue = getValueAtPath(context.body, relativeArrayPath);
    const firstItem = Array.isArray(arrayValue) && arrayValue.length > 0 ? arrayValue[0] : null;
    const selectedNestedChildPaths = paths
      .filter((path) => path.startsWith(`${arrayPath}[`))
      .map((path) => path.slice(arrayPath.length + 1).replace(/^\d+\]\.?/, ''))
      .map((path) => path.replace(/^\./, ''))
      .filter((path) => path.length > 0);

    const inferredNestedChildPaths = firstItem && isRecord(firstItem)
      ? collectResponsePaths(firstItem, 40, 6).filter((path) => {
          const value = getValueAtPath(firstItem, path);
          return !isRecord(value) && !Array.isArray(value);
        })
      : [];

    const cleanPaths = Array.from(new Set(
      (selectedNestedChildPaths.length > 0 ? selectedNestedChildPaths : inferredNestedChildPaths)
        .map((path) => path.replace(/^\[\d+\]\.?/, ''))
        .filter((path) => path.length > 0),
    ));

    const fields = cleanPaths.map((path) => `      "${path}": ${toItemAccessor(path)}`).join(',\n');
    const extraFields = paths
      .filter((path) => path !== arrayPath && !path.startsWith(`${arrayPath}[`))
      .map((path) => `      "${path}": helpers.get("${path}")`)
      .join(',\n');
    const mergedFields = [fields, extraFields].filter((part) => part.trim() !== '').join(',\n');
    const selectedPaths = paths.map((path) => `"${path}"`).join(', ');

    return [
      '// Itera sobre un array anidado dentro del body.',
      `const rows = (helpers.get("${arrayPath}") ?? []).map(item => ({`,
      mergedFields,
      '}));',
      'return {',
      '  title: "custom-table-view",',
      `  columnNames: ${serializedColumnNames},`,
      '  selectedPaths: [',
      `    ${selectedPaths}`,
      '  ],',
      '  rows,',
      '};',
    ].join('\n');
  }

  if (!isArrayIteration && hasBodySelection && typeof context?.body === 'string') {
    const selectedPaths = paths.map((path) => `"${path}"`).join(', ');

    return [
      '// Parser para body de texto plano con bloques y lineas tipo key=value.',
      '// Cada vez que aparece "Estacion ..." se abre una nueva fila.',
      'const raw = String(helpers.context.body ?? "");',
      'const rows = [];',
      'let current = null;',
      '',
      'const pushCurrent = () => {',
      '  if (!current) return;',
      '  if (Object.keys(current).length === 0) return;',
      '  rows.push(current);',
      '  current = null;',
      '};',
      '',
      'const lines = raw.replace(/\\r\\n/g, "\\n").replace(/\\r/g, "\\n").split("\\n");',
      'for (const originalLine of lines) {',
      '  const line = originalLine.replace(/^\\s+|\\s+$/g, "");',
      '  if (!line) {',
      '    pushCurrent();',
      '    continue;',
      '  }',
      '',
      '  const stationMatch = line.match(/^Estacion\\s+(.+)$/i);',
      '  if (stationMatch) {',
      '    pushCurrent();',
      '    current = { Estacion: stationMatch[1].trim() };',
      '    continue;',
      '  }',
      '',
      '  if (!current) {',
      '    current = {};',
      '  }',
      '',
      '  const kvMatch = line.match(/^([^:=]+?)\\s*(?:=|:)\\s*(.+)$/);',
      '  if (kvMatch) {',
      '    const key = kvMatch[1].trim();',
      '    const value = kvMatch[2].trim();',
      '    current[key] = value;',
      '  } else {',
      '    const notes = Array.isArray(current.__notes) ? current.__notes : [];',
      '    notes.push(line);',
      '    current.__notes = notes;',
      '  }',
      '}',
      'pushCurrent();',
      '',
      'const allColumns = new Set(["Estacion"]);',
      'for (const row of rows) {',
      '  Object.keys(row).forEach((key) => allColumns.add(key));',
      '}',
      '',
      'const columns = Array.from(allColumns);',
      'const normalizedRows = rows.map((row) => {',
      '  const nextRow = { ...row };',
      '  if (Array.isArray(nextRow.__notes)) {',
      '    nextRow.__notes = nextRow.__notes.join(" | ");',
      '  }',
      '  return nextRow;',
      '});',
      '',
      'return {',
      '  title: "custom-table-view",',
      `  columnNames: ${serializedColumnNames},`,
      '  selectedPaths: [',
      `    ${selectedPaths}`,
      '  ],',
      '  columns,',
      '  rows: normalizedRows,',
      '};',
    ].join('\n');
  }
  
  if (isArrayIteration) {
    const bodyArrayPaths = paths.filter((path) => path.startsWith('body.[*]'));
    const nonBodyPaths = paths.filter((path) => !path.startsWith('body.[*]'));
    const cleanPaths = bodyArrayPaths
      .map((path) => path.replace('body.[*].', ''))
      .map((path) => path.replace(/^\[\d+\]\./, ''))
      .filter((path) => path.length > 0);
    
    const fields = cleanPaths.map((path) => '      "' + path + '": ' + toItemAccessor(path)).join(',\n');

    const extraFields = nonBodyPaths.map((path) => `      "${path}": helpers.get("${path}")`).join(',\n');
    const mergedFields = [fields, extraFields].filter((part) => part.trim() !== '').join(',\n');
    const selectedPaths = paths.map((path) => `"${path}"`).join(', ');

    return [
      '// Itera sobre todos los elementos del array',
      'const rows = helpers.context.body.map(item => ({',
      mergedFields,
      '}));',
      'return {',
      '  title: "custom-table-view",',
      `  columnNames: ${serializedColumnNames},`,
      '  selectedPaths: [',
      `    ${selectedPaths}`,
      '  ],',
      '  rows,',
      '};',
    ].join('\n');
  }

  const scriptLines = paths.map((path) => `      "${path}": helpers.get("${path}"),`);
  const selectedPaths = paths.map((path) => `"${path}"`).join(', ');

  return [
    '// return any structure you want to visualize later.',
    '// available helpers: helpers.get(path), helpers.pick(paths), helpers.context',
    'return {',
    '  title: "custom-table-view",',
    `  columnNames: ${serializedColumnNames},`,
    '  selectedPaths: [',
    `    ${selectedPaths}`,
    '  ],',
    '  values: {',
    ...scriptLines,
    '  },',
    '};',
  ].join('\n');
}

function cloneForScriptRuntime<T>(value: T): T {
  if (typeof structuredClone === 'function') {
    try {
      return structuredClone(value);
    } catch {
      // Fallback below.
    }
  }

  try {
    return JSON.parse(JSON.stringify(value)) as T;
  } catch {
    return value;
  }
}

function stripScriptLiteralsAndComments(script: string): string {
  const withoutBlockComments = script.replace(/\/\*[\s\S]*?\*\//g, '');
  const withoutLineComments = withoutBlockComments.replace(/(^|[^:\\])\/\/.*$/gm, '$1');
  return withoutLineComments.replace(/(["'`])(?:\\.|(?!\1)[\s\S])*\1/g, '""');
}

function createTableFromPaths(source: unknown, paths: string[]): { columns: string[]; rows: Array<Record<string, unknown>> } {
  const cleanedPaths = paths.map((path) => path.trim()).filter((path) => path !== '');
  const row = Object.fromEntries(cleanedPaths.map((path) => [path, getValueAtPath(source, path)]));
  return {
    columns: cleanedPaths,
    rows: [row],
  };
}

function stringifyTableCell(value: unknown): string {
  if (value === null || value === undefined) {
    return '';
  }

  if (typeof value === 'object') {
    try {
      return JSON.stringify(value);
    } catch {
      return '';
    }
  }

  return String(value);
}

function escapeTsvCell(value: string): string {
  const normalized = value.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  return normalized.replace(/\t/g, ' ');
}

function tableToTsv(
  columns: string[],
  rows: Array<Record<string, unknown>>,
  columnLabels: Record<string, string> = {},
): string {
  const header = columns.map((column) => escapeTsvCell(columnLabels[column] ?? column)).join('\t');
  const body = rows.map((row) => columns.map((column) => escapeTsvCell(stringifyTableCell(row[column]))).join('\t'));
  return [header, ...body].join('\n');
}

async function copyToClipboard(text: string): Promise<void> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }

  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.style.position = 'fixed';
  textarea.style.opacity = '0';
  document.body.appendChild(textarea);
  textarea.focus();
  textarea.select();

  const success = document.execCommand('copy');
  document.body.removeChild(textarea);

  if (!success) {
    throw new Error('No se pudo copiar al portapapeles.');
  }
}

function isScriptTableOutput(value: unknown): value is { columns: string[]; rows: Array<Record<string, unknown>> } {
  if (!isRecord(value) || !Array.isArray(value.columns) || !Array.isArray(value.rows)) {
    return false;
  }

  return value.columns.every((column) => typeof column === 'string')
    && value.rows.every((row) => isRecord(row));
}

function isEmptyScriptOutput(output: unknown): boolean {
  if (output === null || output === undefined || output === '') {
    return true;
  }

  if (Array.isArray(output)) {
    return output.length === 0;
  }

  if (isRecord(output)) {
    if (Array.isArray(output.rows)) {
      return output.rows.length === 0;
    }

    return Object.keys(output).length === 0;
  }

  return false;
}

function hasMeaningfulResponseBody(body: unknown): boolean {
  if (body === null || body === undefined) {
    return false;
  }

  if (typeof body === 'string') {
    return body.trim() !== '';
  }

  if (Array.isArray(body)) {
    return body.length > 0;
  }

  if (isRecord(body)) {
    return Object.keys(body).length > 0;
  }

  return true;
}

function validatePostResponseScript(script: string, _response: unknown): string | null {
  const normalizedScript = script.trim();
  if (!normalizedScript) {
    return 'El script post-respuesta esta vacio.';
  }

  if (!/\breturn\b/.test(normalizedScript)) {
    return 'El script debe incluir al menos un return con los datos a visualizar.';
  }

  const scriptForValidation = stripScriptLiteralsAndComments(normalizedScript);
  const blocked = POST_RESPONSE_BLOCKED_PATTERNS.find(({ pattern }) => pattern.test(scriptForValidation));
  if (blocked) {
    return blocked.reason;
  }

  return null;
}

function executePostResponseScript(script: string, response: unknown): { output: unknown; error: string | null } {
  const validationError = validatePostResponseScript(script, response);
  if (validationError) {
    return { output: null, error: validationError };
  }

  try {
    const safeResponse = cloneForScriptRuntime(response);
    const runner = new Function(
      'response',
      'helpers',
      'window',
      'document',
      'globalThis',
      'global',
      'self',
      'Function',
      'fetch',
      'XMLHttpRequest',
      'WebSocket',
      'EventSource',
      'localStorage',
      'sessionStorage',
      'indexedDB',
      'caches',
      'setTimeout',
      'setInterval',
      'requestAnimationFrame',
      `'use strict';\n${script}`,
    );

    const helpers = {
      context: safeResponse,
      response: safeResponse,
      body: getValueAtPath(safeResponse, 'body'),
      headers: getValueAtPath(safeResponse, 'headers'),
      meta: getValueAtPath(safeResponse, 'meta'),
      get: (path: string) => getValueAtPath(safeResponse, path),
      pick: (paths: string[]) => Object.fromEntries(paths.map((path) => [path, getValueAtPath(safeResponse, path)])),
      table: (paths: string[]) => createTableFromPaths(safeResponse, paths),
    };

    const output = runner(
      safeResponse,
      helpers,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
    );
    return { output, error: null };
  } catch (error) {
    return {
      output: null,
      error: error instanceof Error ? error.message : 'Error ejecutando el script post-respuesta.',
    };
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function isHttpMethod(value: unknown): value is HttpMethod {
  return value === 'GET' || value === 'POST' || value === 'PUT' || value === 'PATCH' || value === 'DELETE';
}

function isBodyMode(value: unknown): value is BodyMode {
  return value === 'RAW' || value === 'JSON';
}

function createHistoryId() {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID();
  }

  return `history-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function isFavoriteEnvironment(value: unknown): value is FavoriteEnvironment {
  return value === 'DEV' || value === 'QA' || value === 'PROD';
}

function getFavoriteEnvironmentSortOrder(value: FavoriteEnvironment): number {
  switch (value) {
    case 'DEV':
      return 0;
    case 'PROD':
      return 1;
    case 'QA':
      return 2;
    default:
      return 99;
  }
}

function compareFavoriteEnvironment(left: FavoriteEnvironment, right: FavoriteEnvironment): number {
  return getFavoriteEnvironmentSortOrder(left) - getFavoriteEnvironmentSortOrder(right);
}

function compareHttpMethod(left: HttpMethod, right: HttpMethod): number {
  return left.localeCompare(right);
}

function normalizeFavoriteEndpoint(value: string): string {
  return value.trim();
}

function normalizeFavoriteBaseEndpoint(value: string): string {
  return value.trim().replace(/\/+$/, '');
}

function normalizeFavoriteCommand(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) {
    return '';
  }

  const withLeadingSlash = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  return withLeadingSlash.replace(/\/+/g, '/');
}

function buildEndpointFromBaseAndCommand(baseEndpoint: string, command: string): string {
  const normalizedBase = normalizeFavoriteBaseEndpoint(baseEndpoint);
  const normalizedCommand = normalizeFavoriteCommand(command);

  if (!normalizedBase || !normalizedCommand) {
    return '';
  }

  const baseWithoutTrailingSlash = normalizedBase.replace(/\/+$/, '');
  const commandWithoutLeadingSlash = normalizedCommand.replace(/^\/+/, '');
  return `${baseWithoutTrailingSlash}/${commandWithoutLeadingSlash}`;
}

function extractPathParams(url: string): string[] {
  const matches = url.match(/:([A-Za-z_][A-Za-z0-9_]*)/g);
  if (!matches) return [];
  return Array.from(new Set(matches.map((m) => m.slice(1))));
}

function applyPathParams(url: string, params: Record<string, string>): string {
  return url.replace(/:([A-Za-z_][A-Za-z0-9_]*)/g, (_match, name: string) => {
    return params[name] !== undefined && params[name] !== '' ? encodeURIComponent(params[name]) : `:${name}`;
  });
}

function applyEndpointTemplateParams(url: string, params: Record<string, string>): string {
  return url.replace(genericPlaceholderPattern, (_match, rawToken: string) => {
    const token = rawToken.trim();

    if (token.startsWith('secret:')) {
      return `{{${token}}}`;
    }

    if (params[token] !== undefined && params[token] !== '') {
      return encodeURIComponent(params[token]);
    }

    return `{{${token}}}`;
  });
}

function extractEndpointRuntimeParams(url: string): Array<{ name: string; kind: 'path' | 'template' }> {
  const pathParams = extractPathParams(url);
  const templateParams = extractPlaceholders(url).filter((token) => !pathParams.includes(token));

  return [
    ...pathParams.map((name) => ({ name, kind: 'path' as const })),
    ...templateParams.map((name) => ({ name, kind: 'template' as const })),
  ];
}

function renameDuplicateEndpointParams(endpoint: string, existingEndpoints: string[]): string {
  const usedNames = new Set<string>();
  existingEndpoints.forEach((existingEndpoint) => {
    extractEndpointRuntimeParams(existingEndpoint).forEach((param) => usedNames.add(param.name));
  });

  const renameMap = new Map<string, string>();
  const reservedNames = new Set<string>(usedNames);

  extractEndpointRuntimeParams(endpoint).forEach((param) => {
    const baseName = param.name;
    if (!reservedNames.has(baseName)) {
      renameMap.set(baseName, baseName);
      reservedNames.add(baseName);
      return;
    }

    let candidate = baseName;
    let suffix = 1;
    while (reservedNames.has(candidate) || renameMap.has(candidate)) {
      candidate = `${baseName}${suffix}`;
      suffix += 1;
    }

    renameMap.set(baseName, candidate);
    reservedNames.add(candidate);
  });

  if (renameMap.size === 0) {
    return endpoint;
  }

  let renamedEndpoint = endpoint.replace(/:([A-Za-z_][A-Za-z0-9_]*)/g, (match, name: string) => {
    const nextName = renameMap.get(name);
    return nextName && nextName !== name ? match.replace(name, nextName) : match;
  });

  renamedEndpoint = renamedEndpoint.replace(genericPlaceholderPattern, (match, rawToken: string) => {
    const token = rawToken.trim();
    const nextName = renameMap.get(token);
    return nextName && nextName !== token ? `{{${nextName}}}` : match;
  });

  return renamedEndpoint;
}

function syncMatchingParamValuesAcrossTuples(
  runtimeMap: Record<string, Record<string, string>>,
  pathMap: Record<string, Record<string, string>>,
  overrides?: Record<string, string>,
): { runtimeParamsByTupleId: Record<string, Record<string, string>>; pathParamValues: Record<string, Record<string, string>> } {
  const nextRuntime = { ...runtimeMap };
  const nextPath = { ...pathMap };
  const authoritativeValues = new Map<string, string>();

  Object.entries(overrides ?? {}).forEach(([name, value]) => {
    if (value !== undefined && value !== '') {
      authoritativeValues.set(name, value);
    }
  });

  if (authoritativeValues.size === 0) {
    Object.values(nextRuntime).forEach((params) => {
      Object.entries(params).forEach(([name, value]) => {
        if (value !== undefined && value !== '') {
          authoritativeValues.set(name, value);
        }
      });
    });

    Object.values(nextPath).forEach((params) => {
      Object.entries(params).forEach(([name, value]) => {
        if (value !== undefined && value !== '') {
          authoritativeValues.set(name, value);
        }
      });
    });
  }

  Object.keys(nextRuntime).forEach((tupleIdKey) => {
    const params = nextRuntime[tupleIdKey] ?? {};
    const updated = { ...params };
    Object.keys(updated).forEach((name) => {
      const value = authoritativeValues.get(name);
      if (value !== undefined) {
        updated[name] = value;
      }
    });
    nextRuntime[tupleIdKey] = updated;
  });

  Object.keys(nextPath).forEach((endpointKey) => {
    const params = nextPath[endpointKey] ?? {};
    const updated = { ...params };
    Object.keys(updated).forEach((name) => {
      const value = authoritativeValues.get(name);
      if (value !== undefined) {
        updated[name] = value;
      }
    });
    nextPath[endpointKey] = updated;
  });

  return {
    runtimeParamsByTupleId: nextRuntime,
    pathParamValues: nextPath,
  };
}

function reconcileEditedEndpointParamValues(
  previousEndpoint: string,
  nextEndpoint: string,
  currentParams: Record<string, string>,
  tupleId: string | null,
  runtimeParamsByTupleId: Record<string, Record<string, string>>,
  pathParamValues: Record<string, Record<string, string>>,
): Record<string, string> {
  const previousTokens = extractEndpointRuntimeParams(previousEndpoint).map((param) => param.name);
  const nextTokens = extractEndpointRuntimeParams(nextEndpoint).map((param) => param.name);
  const nextParams = { ...currentParams };

  const findMatchingValue = (token: string): string | undefined => {
    if (nextParams[token] !== undefined && nextParams[token] !== '') {
      return nextParams[token];
    }

    for (const [candidateTupleId, candidateParams] of Object.entries(runtimeParamsByTupleId)) {
      if (candidateTupleId === tupleId) {
        continue;
      }

      const candidateValue = candidateParams[token];
      if (candidateValue !== undefined && candidateValue !== '') {
        return candidateValue;
      }
    }

    for (const candidateParams of Object.values(pathParamValues)) {
      const candidateValue = candidateParams[token];
      if (candidateValue !== undefined && candidateValue !== '') {
        return candidateValue;
      }
    }

    return undefined;
  };

  for (let index = 0; index < Math.max(previousTokens.length, nextTokens.length); index += 1) {
    const previousToken = previousTokens[index];
    const nextToken = nextTokens[index];

    if (!previousToken || !nextToken) {
      continue;
    }

    if (previousToken === nextToken) {
      if (nextParams[nextToken] === undefined && previousToken in nextParams) {
        const recovered = findMatchingValue(nextToken);
        if (recovered !== undefined) {
          nextParams[nextToken] = recovered;
        }
      }
      continue;
    }

    if (nextParams[nextToken] !== undefined && nextParams[nextToken] !== '') {
      delete nextParams[previousToken];
      continue;
    }

    const recoveredValue = findMatchingValue(nextToken);
    if (recoveredValue !== undefined) {
      nextParams[nextToken] = recoveredValue;
    } else {
      delete nextParams[previousToken];
      delete nextParams[nextToken];
    }
  }

  for (const key of Object.keys(nextParams)) {
    if (!nextTokens.includes(key) && !previousTokens.includes(key)) {
      delete nextParams[key];
    }
  }

  return nextParams;
}

function parseParameterGroupBlock(blockText: string): string[] {
  const values = blockText
    .split(/\r?\n/)
    .map((line) => line.replace(/\t+/g, ' ').trim())
    .filter((line) => line !== '')
    .map((line) => {
      const withoutIndex = line.replace(/^\d+[\).:-]?\s+/, '').trim();
      const primaryColumn = withoutIndex.split('|')[0]?.trim() ?? '';
      const firstToken = primaryColumn.split(/\s+/).filter(Boolean)[0] ?? '';
      return firstToken.replace(/[|;,]+$/g, '').trim();
    });

  const unique: string[] = [];
  const seen = new Set<string>();

  values.forEach((value) => {
    if (!seen.has(value)) {
      seen.add(value);
      unique.push(value);
    }
  });

  return unique;
}

function buildEndpointParamAssignmentsFromRelations(
  tokens: string[],
  relations: EndpointParamRelationDraft[],
  tokenValuesByToken: Record<string, string[]>,
): { ok: true; assignments: Array<Record<string, string>> } | { ok: false; message: string } {
  if (relations.length === 0) {
    return { ok: false, message: 'Añade al menos una relacion de parametros para generar tuplas.' };
  }

  let assignments: Array<Record<string, string>> = [{}];
  const relatedTokens = new Set<string>();

  for (const relation of relations) {
    if (relation.sourceToken === relation.targetToken) {
      return {
        ok: false,
        message: `La relacion {{${relation.sourceToken}}} -> {{${relation.targetToken}}} no es válida: origen y destino son iguales.`,
      };
    }

    const sourceValues = tokenValuesByToken[relation.sourceToken] ?? [];
    const targetValues = tokenValuesByToken[relation.targetToken] ?? [];

    if (sourceValues.length === 0) {
      return { ok: false, message: `Faltan valores para {{${relation.sourceToken}}}.` };
    }

    if (targetValues.length === 0) {
      return { ok: false, message: `Faltan valores para {{${relation.targetToken}}}.` };
    }

    relatedTokens.add(relation.sourceToken);
    relatedTokens.add(relation.targetToken);

    const next: Array<Record<string, string>> = [];
    assignments.forEach((assignment) => {
      sourceValues.forEach((sourceValue) => {
        targetValues.forEach((targetValue) => {
          next.push({
            ...assignment,
            [relation.sourceToken]: sourceValue,
            [relation.targetToken]: targetValue,
          });
        });
      });
    });

    assignments = next;
  }

  // Si el usuario tambien cargo valores para tokens fuera de relaciones,
  // se combinan como ejes adicionales para no perderlos.
  tokens.forEach((token) => {
    if (relatedTokens.has(token)) {
      return;
    }

    const values = tokenValuesByToken[token] ?? [];
    if (values.length === 0) {
      return;
    }

    const next: Array<Record<string, string>> = [];
    assignments.forEach((assignment) => {
      values.forEach((value) => {
        next.push({
          ...assignment,
          [token]: value,
        });
      });
    });
    assignments = next;
  });

  const seen = new Set<string>();
  const deduped = assignments.filter((assignment) => {
    const key = tokens.map((token) => `${token}=${assignment[token] ?? ''}`).join('|');
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });

  if (deduped.length === 0) {
    return { ok: false, message: 'No se pudieron construir combinaciones de parámetros con la configuración actual.' };
  }

  return { ok: true, assignments: deduped };
}

function createDefaultFavoriteBaseEndpointName(baseUrl: string): string {
  try {
    const parsedUrl = new URL(baseUrl);
    const route = parsedUrl.pathname.replace(/\/+$/, '').split('/').filter(Boolean).pop() ?? parsedUrl.hostname;
    return route ? `${parsedUrl.hostname} / ${route}` : parsedUrl.hostname;
  } catch {
    return baseUrl;
  }
}

function createDefaultFavoriteCommandName(command: string): string {
  const normalized = normalizeFavoriteCommand(command);
  if (!normalized) {
    return command;
  }

  const lastSegment = normalized.split('/').filter(Boolean).pop() ?? normalized;
  return lastSegment;
}

function createDefaultFavoriteEndpointName(url: string): string {
  try {
    const parsedUrl = new URL(url);
    const route = parsedUrl.pathname.replace(/\/+$/, '').split('/').filter(Boolean).pop() ?? parsedUrl.hostname;
    return route ? `${parsedUrl.hostname} / ${route}` : parsedUrl.hostname;
  } catch {
    return url;
  }
}

function normalizeFavoriteName(value: string): string {
  return value.trim().slice(0, MAX_FAVORITE_NAME_LENGTH);
}

function normalizeFavoriteNameOnSave(value: string): string {
  return value.trimEnd().slice(0, MAX_FAVORITE_NAME_LENGTH);
}

function normalizeRestDescription(value: string): string {
  return value.slice(0, MAX_REST_DESCRIPTION_LENGTH);
}

function getFavoriteMatchRank(value: string, query: string): number {
  const normalizedValue = value.toLowerCase();

  if (normalizedValue.startsWith(query)) {
    return 0;
  }

  if (normalizedValue.includes(query)) {
    return 1;
  }

  return 2;
}

function toFavoriteEndpointEntry(value: string | FavoriteEndpointEntry): FavoriteEndpointEntry | null {
  if (typeof value === 'string') {
    const normalizedUrl = normalizeFavoriteEndpoint(value);
    if (!normalizedUrl) {
      return null;
    }

    return {
      id: createHistoryId(),
      name: normalizeFavoriteName(createDefaultFavoriteEndpointName(normalizedUrl)),
      description: '',
      url: normalizedUrl,
      method: 'GET',
      environment: 'DEV',
      createdAt: new Date().toISOString(),
    };
  }

  if (!isRecord(value) || typeof value.url !== 'string') {
    return null;
  }

  const normalizedUrl = normalizeFavoriteEndpoint(value.url);
  if (!normalizedUrl) {
    return null;
  }

  return {
    id: typeof value.id === 'string' ? value.id : createHistoryId(),
    name: normalizeFavoriteName(typeof value.name === 'string' && value.name.trim() ? value.name.trim() : createDefaultFavoriteEndpointName(normalizedUrl)),
    description: typeof value.description === 'string' ? normalizeRestDescription(value.description) : '',
    url: normalizedUrl,
    method: isHttpMethod(value.method) ? value.method : 'GET',
    defaultRawBody: typeof value.defaultRawBody === 'string' ? value.defaultRawBody : undefined,
    safetyAdvice: typeof value.safetyAdvice === 'string' ? value.safetyAdvice : '',
    safetyCheckActive: typeof value.safetyCheckActive === 'boolean' ? value.safetyCheckActive : undefined,
    environment: isFavoriteEnvironment(value.environment) ? value.environment : 'DEV',
    createdAt: typeof value.createdAt === 'string' ? value.createdAt : new Date().toISOString(),
  };
}

function loadStoredFavoriteEndpoints(): FavoriteEndpointEntry[] {
  try {
    const raw = window.localStorage.getItem(FAVORITE_ENDPOINTS_STORAGE_KEY);
    if (!raw) {
      return [];
    }

    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return [];
    }

    const normalizedEntries = parsed
      .map((entry) => toFavoriteEndpointEntry(entry as string | FavoriteEndpointEntry))
      .filter((entry): entry is FavoriteEndpointEntry => entry !== null);

    return normalizedEntries.filter((entry, index, array) => array.findIndex((candidate) => candidate.url === entry.url && candidate.method === entry.method && candidate.environment === entry.environment) === index);
  } catch {
    return [];
  }
}

function toFavoriteBaseEndpointEntry(value: FavoriteBaseEndpointEntry | string): FavoriteBaseEndpointEntry | null {
  if (typeof value === 'string') {
    const normalizedBase = normalizeFavoriteBaseEndpoint(value);
    if (!normalizedBase) {
      return null;
    }

    return {
      id: createHistoryId(),
      name: normalizeFavoriteName(createDefaultFavoriteBaseEndpointName(normalizedBase)),
      description: '',
      baseUrl: normalizedBase,
      environment: 'DEV',
      createdAt: new Date().toISOString(),
    };
  }

  if (!isRecord(value) || typeof value.baseUrl !== 'string') {
    return null;
  }

  const normalizedBase = normalizeFavoriteBaseEndpoint(value.baseUrl);
  if (!normalizedBase) {
    return null;
  }

  return {
    id: typeof value.id === 'string' ? value.id : createHistoryId(),
    name: normalizeFavoriteName(typeof value.name === 'string' && value.name.trim() ? value.name.trim() : createDefaultFavoriteBaseEndpointName(normalizedBase)),
    description: typeof value.description === 'string' ? normalizeRestDescription(value.description) : '',
    baseUrl: normalizedBase,
    environment: isFavoriteEnvironment(value.environment) ? value.environment : 'DEV',
    createdAt: typeof value.createdAt === 'string' ? value.createdAt : new Date().toISOString(),
  };
}

function loadStoredFavoriteBaseEndpoints(): FavoriteBaseEndpointEntry[] {
  try {
    const raw = window.localStorage.getItem(FAVORITE_BASE_ENDPOINTS_STORAGE_KEY);
    if (!raw) {
      return [];
    }

    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return [];
    }

    const normalizedEntries = parsed
      .map((entry) => toFavoriteBaseEndpointEntry(entry as FavoriteBaseEndpointEntry | string))
      .filter((entry): entry is FavoriteBaseEndpointEntry => entry !== null);

    return normalizedEntries.filter(
      (entry, index, array) => array.findIndex((candidate) => candidate.baseUrl === entry.baseUrl && candidate.environment === entry.environment) === index,
    );
  } catch {
    return [];
  }
}

function toFavoriteCommandEntry(value: FavoriteCommandEntry | string): FavoriteCommandEntry | null {
  if (typeof value === 'string') {
    const normalizedCommand = normalizeFavoriteCommand(value);
    if (!normalizedCommand) {
      return null;
    }

    return {
      id: createHistoryId(),
      name: normalizeFavoriteName(createDefaultFavoriteCommandName(normalizedCommand)),
      description: '',
      command: normalizedCommand,
      defaultRawBody: '',
      postResponseScript: '',
      method: 'GET',
      createdAt: new Date().toISOString(),
    };
  }

  if (!isRecord(value) || typeof value.command !== 'string') {
    return null;
  }

  const normalizedCommand = normalizeFavoriteCommand(value.command);
  if (!normalizedCommand) {
    return null;
  }

  return {
    id: typeof value.id === 'string' ? value.id : createHistoryId(),
    name: normalizeFavoriteName(typeof value.name === 'string' && value.name.trim() ? value.name.trim() : createDefaultFavoriteCommandName(normalizedCommand)),
    description: typeof value.description === 'string' ? normalizeRestDescription(value.description) : '',
    command: normalizedCommand,
    defaultRawBody: typeof value.defaultRawBody === 'string' ? value.defaultRawBody : '',
    safetyAdvice: typeof value.safetyAdvice === 'string' ? value.safetyAdvice : '',
    safetyCheckActive: typeof value.safetyCheckActive === 'boolean' ? value.safetyCheckActive : undefined,
    postResponseScript: typeof value.postResponseScript === 'string' ? value.postResponseScript : '',
    method: isHttpMethod(value.method) ? value.method : 'GET',
    createdAt: typeof value.createdAt === 'string' ? value.createdAt : new Date().toISOString(),
  };
}

function loadStoredFavoriteCommands(): FavoriteCommandEntry[] {
  try {
    const raw = window.localStorage.getItem(FAVORITE_COMMANDS_STORAGE_KEY);
    if (!raw) {
      return [];
    }

    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return [];
    }

    const normalizedEntries = parsed
      .map((entry) => toFavoriteCommandEntry(entry as FavoriteCommandEntry | string))
      .filter((entry): entry is FavoriteCommandEntry => entry !== null);

    return normalizedEntries.filter(
      (entry, index, array) => array.findIndex((candidate) => (
        candidate.command === entry.command
        && candidate.method === entry.method
        && (candidate.defaultRawBody ?? '') === (entry.defaultRawBody ?? '')
        && (candidate.safetyAdvice ?? '') === (entry.safetyAdvice ?? '')
        && (candidate.safetyCheckActive ?? null) === (entry.safetyCheckActive ?? null)
        && normalizeRestDescription(candidate.description ?? '') === normalizeRestDescription(entry.description ?? '')
        && (candidate.postResponseScript ?? '') === (entry.postResponseScript ?? '')
      )) === index,
    );
  } catch {
    return [];
  }
}

function getMatchingFavoriteEndpoints(query: string, favorites: FavoriteEndpointEntry[]): FavoriteEndpointEntry[] {
  const normalizedQuery = normalizeFavoriteEndpoint(query).toLowerCase();
  if (normalizedQuery.length < 3) {
    return [];
  }

  return favorites
    .filter((favorite) =>
      favorite.url.toLowerCase().includes(normalizedQuery)
      || favorite.name.toLowerCase().includes(normalizedQuery)
      || favorite.description.toLowerCase().includes(normalizedQuery),
    )
    .sort((left, right) => {
      const leftRank = Math.min(
        getFavoriteMatchRank(left.url, normalizedQuery),
        getFavoriteMatchRank(left.name, normalizedQuery),
        getFavoriteMatchRank(left.description, normalizedQuery),
      );
      const rightRank = Math.min(
        getFavoriteMatchRank(right.url, normalizedQuery),
        getFavoriteMatchRank(right.name, normalizedQuery),
        getFavoriteMatchRank(right.description, normalizedQuery),
      );

      if (leftRank !== rightRank) {
        return leftRank - rightRank;
      }

      return left.name.localeCompare(right.name);
    })
    .slice(0, 8);
}

function getMatchingFavoriteBaseEndpoints(query: string, favorites: FavoriteBaseEndpointEntry[]): FavoriteBaseEndpointEntry[] {
  const normalizedQuery = normalizeFavoriteBaseEndpoint(query).toLowerCase();
  if (normalizedQuery.length < 1) {
    return [];
  }

  const queryTokens = normalizedQuery.split(/\s+/).filter((token) => token.length > 0);

  return favorites
    .filter((favorite) => {
      const searchableText = `${favorite.baseUrl} ${favorite.name} ${favorite.description}`.toLowerCase();
      return queryTokens.every((token) => searchableText.includes(token));
    })
    .sort((left, right) => {
      const leftRank = Math.min(
        ...queryTokens.map((token) => Math.min(
          getFavoriteMatchRank(left.baseUrl, token),
          getFavoriteMatchRank(left.name, token),
          getFavoriteMatchRank(left.description, token),
        )),
      );
      const rightRank = Math.min(
        ...queryTokens.map((token) => Math.min(
          getFavoriteMatchRank(right.baseUrl, token),
          getFavoriteMatchRank(right.name, token),
          getFavoriteMatchRank(right.description, token),
        )),
      );

      if (leftRank !== rightRank) {
        return leftRank - rightRank;
      }

      return left.name.localeCompare(right.name);
    });
}

function getMatchingFavoriteCommands(query: string, favorites: FavoriteCommandEntry[]): FavoriteCommandEntry[] {
  const normalizedQuery = query.trim().toLowerCase();
  if (normalizedQuery.length < 1) {
    return [];
  }

  return favorites
    .filter((favorite) =>
      favorite.command.toLowerCase().includes(normalizedQuery)
      || favorite.name.toLowerCase().includes(normalizedQuery)
      || favorite.description.toLowerCase().includes(normalizedQuery),
    )
    .sort((left, right) => {
      const leftRank = Math.min(
        getFavoriteMatchRank(left.command, normalizedQuery),
        getFavoriteMatchRank(left.name, normalizedQuery),
        getFavoriteMatchRank(left.description, normalizedQuery),
      );
      const rightRank = Math.min(
        getFavoriteMatchRank(right.command, normalizedQuery),
        getFavoriteMatchRank(right.name, normalizedQuery),
        getFavoriteMatchRank(right.description, normalizedQuery),
      );

      if (leftRank !== rightRank) {
        return leftRank - rightRank;
      }

      return left.name.localeCompare(right.name);
    });
}

function createFavoriteRequestName(method: HttpMethod, url: string): string {
  return deriveRequestName(method, url);
}

function loadStoredFavoriteRequests(): FavoriteRequestEntry[] {
  try {
    const raw = window.localStorage.getItem(FAVORITE_REQUESTS_STORAGE_KEY);
    if (!raw) {
      return [];
    }

    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return [];
    }

    return parsed.flatMap((candidate) => {
      if (!isRecord(candidate)) {
        return [];
      }

      const method = isHttpMethod(candidate.method) ? candidate.method : null;
      const bodyMode = isBodyMode(candidate.bodyMode) ? candidate.bodyMode : 'RAW';
      if (!method || typeof candidate.id !== 'string' || typeof candidate.name !== 'string' || typeof candidate.url !== 'string') {
        return [];
      }

      return [{
        id: candidate.id,
        name: normalizeFavoriteName(candidate.name),
        description: typeof candidate.description === 'string' ? normalizeRestDescription(candidate.description) : '',
        createdAt: typeof candidate.createdAt === 'string' ? candidate.createdAt : new Date().toISOString(),
        source: candidate.source === 'history' ? 'history' : 'composer',
        environment: isFavoriteEnvironment(candidate.environment) ? candidate.environment : 'DEV',
        method,
        url: candidate.url,
        headers: isRecord(candidate.headers) ? Object.fromEntries(Object.entries(candidate.headers).map(([key, value]) => [key, String(value ?? '')])) : {},
        query: isRecord(candidate.query) ? Object.fromEntries(Object.entries(candidate.query).map(([key, value]) => [key, String(value ?? '')])) : {},
        bodyMode,
        body: candidate.body,
        timeoutMs: typeof candidate.timeoutMs === 'number' ? candidate.timeoutMs : 15000,
        allowInsecureTls: typeof candidate.allowInsecureTls === 'boolean' ? candidate.allowInsecureTls : true,
      } satisfies FavoriteRequestEntry];
    });
  } catch {
    return [];
  }
}

function toSafeImportedRow(value: unknown): ImportedRow | undefined {
  if (!isRecord(value) || !Array.isArray(value.cells) || !isRecord(value.fields)) {
    return undefined;
  }

  return {
    rowNumber: typeof value.rowNumber === 'number' ? value.rowNumber : 1,
    cells: value.cells.map((cell) => String(cell ?? '')),
    fields: Object.fromEntries(Object.entries(value.fields).map(([key, entryValue]) => [key, String(entryValue ?? '')])),
  };
}

function toSafeBatchRequestEntry(value: unknown): BatchRequestEntry | undefined {
  if (!isRecord(value) || !isRecord(value.fields) || typeof value.endpoint !== 'string') {
    return undefined;
  }

  return {
    rowNumber: typeof value.rowNumber === 'number' ? value.rowNumber : 1,
    receivedAt: typeof value.receivedAt === 'string' ? value.receivedAt : undefined,
    fields: Object.fromEntries(Object.entries(value.fields).map(([key, entryValue]) => [key, String(entryValue ?? '')])),
    endpoint: value.endpoint,
    endpointKey: typeof value.endpointKey === 'string' ? value.endpointKey : undefined,
    endpointTemplate: typeof value.endpointTemplate === 'string' ? value.endpointTemplate : undefined,
    restParameters: isRecord(value.restParameters)
      ? Object.fromEntries(Object.entries(value.restParameters).map(([key, entryValue]) => [key, String(entryValue ?? '')]))
      : undefined,
    headers: isRecord(value.headers) ? value.headers : undefined,
    query: isRecord(value.query) ? value.query : undefined,
    bodyMode: isBodyMode(value.bodyMode) ? value.bodyMode : undefined,
    body: value.body,
    ok: typeof value.ok === 'boolean' ? value.ok : false,
    status: typeof value.status === 'number' ? value.status : undefined,
    statusText: typeof value.statusText === 'string' ? value.statusText : undefined,
    errorDetail: typeof value.errorDetail === 'string' || value.errorDetail === null ? value.errorDetail : undefined,
    durationMs: typeof value.durationMs === 'number' ? value.durationMs : undefined,
    responseBody: value.responseBody,
    responseHeaders: isRecord(value.responseHeaders)
      ? Object.fromEntries(Object.entries(value.responseHeaders).map(([key, entryValue]) => [key, String(entryValue ?? '')]))
      : undefined,
  };
}

function toSafeBatchSummary(value: unknown): BatchHistorySummary | undefined {
  if (!isRecord(value) || !Array.isArray(value.endpoints) || !Array.isArray(value.requests)) {
    return undefined;
  }

  return {
    totalRequests: typeof value.totalRequests === 'number' ? value.totalRequests : 0,
    successCount: typeof value.successCount === 'number' ? value.successCount : 0,
    errorCount: typeof value.errorCount === 'number' ? value.errorCount : 0,
    endpoints: value.endpoints.map((endpoint) => String(endpoint ?? '')),
    endpointConfigurations: Array.isArray(value.endpointConfigurations)
      ? value.endpointConfigurations
        .map(toSafeBatchEndpointConfiguration)
        .filter((configuration): configuration is BatchEndpointConfiguration => configuration !== undefined)
      : undefined,
    restParameters: toSafeRestParameterMap(value.restParameters),
    sourceFileName: typeof value.sourceFileName === 'string' ? value.sourceFileName : undefined,
    sourceColumns: Array.isArray(value.sourceColumns) ? value.sourceColumns.map((column) => String(column ?? '')) : undefined,
    sourceHasHeaderRow: typeof value.sourceHasHeaderRow === 'boolean' ? value.sourceHasHeaderRow : false,
    requests: value.requests.map(toSafeBatchRequestEntry).filter((request): request is BatchRequestEntry => request !== undefined),
    requestsComplete: typeof value.requestsComplete === 'boolean' ? value.requestsComplete : false,
    truncated: typeof value.truncated === 'boolean' ? value.truncated : undefined,
  };
}

function toSafeBatchEndpointConfiguration(value: unknown): BatchEndpointConfiguration | undefined {
  if (
    !isRecord(value)
    || typeof value.key !== 'string'
    || typeof value.endpoint !== 'string'
    || typeof value.endpointTemplate !== 'string'
    || !isRecord(value.runtimeParams)
    || !isRecord(value.headersTemplate)
    || !isRecord(value.queryTemplate)
  ) {
    return undefined;
  }

  return {
    key: value.key,
    endpoint: value.endpoint,
    endpointTemplate: value.endpointTemplate,
    runtimeParams: Object.fromEntries(Object.entries(value.runtimeParams).map(([key, entryValue]) => [key, String(entryValue ?? '')])),
    headersTemplate: value.headersTemplate,
    queryTemplate: value.queryTemplate,
    bodyMode: isBodyMode(value.bodyMode) ? value.bodyMode : 'RAW',
    bodyTemplate: value.bodyTemplate,
  };
}

function toSafeRestParameterMap(value: unknown): Record<string, string[]> | undefined {
  if (!isRecord(value)) {
    return undefined;
  }

  return Object.fromEntries(Object.entries(value).flatMap(([name, values]) => (
    Array.isArray(values) ? [[name, values.map((entry) => String(entry ?? ''))]] : []
  )));
}

function loadStoredHistory(): RequestHistoryEntry[] {
  try {
    const raw = window.localStorage.getItem(REQUEST_HISTORY_STORAGE_KEY);
    if (!raw) {
      return [];
    }

    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return [];
    }

    return parsed.flatMap((candidate) => {
      if (!isRecord(candidate)) {
        return [];
      }

      const entry = candidate;
        const method = isHttpMethod(entry.method) ? entry.method : null;
        const bodyMode = isBodyMode(entry.bodyMode) ? entry.bodyMode : 'RAW';

        if (!method || typeof entry.id !== 'string' || typeof entry.name !== 'string' || typeof entry.url !== 'string' || typeof entry.sentAt !== 'string') {
          return [];
        }

        return [{
          id: entry.id,
          name: entry.name,
          origin: entry.origin === 'collection-import' ? 'collection-import' : 'runtime',
          sentAt: entry.sentAt,
          method,
          url: entry.url,
          headers: isRecord(entry.headers) ? Object.fromEntries(Object.entries(entry.headers).map(([key, value]) => [key, String(value ?? '')])) : {},
          query: isRecord(entry.query) ? Object.fromEntries(Object.entries(entry.query).map(([key, value]) => [key, String(value ?? '')])) : {},
          bodyMode,
          body: entry.body,
          row: toSafeImportedRow(entry.row),
          ok: typeof entry.ok === 'boolean' ? entry.ok : undefined,
          status: typeof entry.status === 'number' ? entry.status : undefined,
          statusText: typeof entry.statusText === 'string' ? entry.statusText : undefined,
          durationMs: typeof entry.durationMs === 'number' ? entry.durationMs : undefined,
          finalUrl: typeof entry.finalUrl === 'string' ? entry.finalUrl : undefined,
          responseBody: entry.responseBody,
          responseHeaders: isRecord(entry.responseHeaders)
            ? Object.fromEntries(Object.entries(entry.responseHeaders).map(([key, value]) => [key, String(value ?? '')]))
            : undefined,
          restParameters: toSafeRestParameterMap(entry.restParameters),
          errorDetail: typeof entry.errorDetail === 'string' || entry.errorDetail === null ? entry.errorDetail : undefined,
          scriptOutput: entry.scriptOutput,
          scriptCommandId: typeof entry.scriptCommandId === 'string' ? entry.scriptCommandId : undefined,
          scriptCommandLabel: typeof entry.scriptCommandLabel === 'string' ? entry.scriptCommandLabel : undefined,
          batchSummary: toSafeBatchSummary(entry.batchSummary),
        } satisfies RequestHistoryEntry];
      })
      .slice(0, MAX_REQUEST_HISTORY_ENTRIES);
  } catch {
    return [];
  }
}

function formatHistoryDate(value: string): string {
  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return value;
  }

  return new Intl.DateTimeFormat('es-ES', {
    dateStyle: 'short',
    timeStyle: 'medium',
  }).format(date);
}

function deriveRequestName(method: HttpMethod, url: string, fallback?: string): string {
  if (fallback?.trim()) {
    return fallback.trim();
  }

  try {
    const parsedUrl = new URL(url);
    const route = parsedUrl.pathname.replace(/\/+$/, '') || '/';
    return `${method} ${parsedUrl.hostname}${route}`;
  } catch {
    return `${method} ${url}`;
  }
}

function toBaseUrl(rawUrl: string): string {
  try {
    const parsedUrl = new URL(rawUrl);
    parsedUrl.search = '';
    return parsedUrl.toString();
  } catch {
    return rawUrl;
  }
}

function flattenPostmanItems(items: PostmanCollectionItem[] | undefined): PostmanCollectionItem[] {
  if (!items) {
    return [];
  }

  return items.flatMap((item) => (item.item && item.item.length > 0 ? flattenPostmanItems(item.item) : [item]));
}

function resolvePostmanUrlDefinition(url: string | PostmanUrlDefinition | undefined): string {
  if (typeof url === 'string') {
    return url;
  }

  if (!url) {
    return '';
  }

  if (url.raw) {
    return url.raw;
  }

  const protocol = url.protocol ? `${url.protocol}://` : '';
  const host = Array.isArray(url.host) ? url.host.join('.') : '';
  const path = Array.isArray(url.path) ? `/${url.path.join('/')}` : '';
  const queryString = Array.isArray(url.query)
    ? url.query
        .filter((entry) => entry.key)
        .map((entry) => `${encodeURIComponent(String(entry.key ?? ''))}=${encodeURIComponent(String(entry.value ?? ''))}`)
        .join('&')
    : '';

  return `${protocol}${host}${path}${queryString ? `?${queryString}` : ''}`;
}

function extractQueryMap(rawUrl: string, fallbackUrl?: PostmanUrlDefinition): Record<string, string> {
  try {
    const parsedUrl = new URL(rawUrl);
    return Object.fromEntries(parsedUrl.searchParams.entries());
  } catch {
    if (!fallbackUrl?.query) {
      return {};
    }

    return Object.fromEntries(
      fallbackUrl.query
        .filter((entry) => entry.key)
        .map((entry) => [String(entry.key), String(entry.value ?? '')]),
    );
  }
}

function parseImportedBody(rawBody: string): { bodyMode: BodyMode; body: unknown } {
  const trimmed = rawBody.trim();

  if (!trimmed) {
    return { bodyMode: 'RAW', body: '' };
  }

  try {
    return { bodyMode: 'JSON', body: JSON.parse(rawBody) };
  } catch {
    return { bodyMode: 'RAW', body: rawBody };
  }
}

function buildPostmanUrlDefinition(rawUrl: string): string | PostmanUrlDefinition {
  try {
    const parsedUrl = new URL(rawUrl);
    return {
      raw: rawUrl,
      protocol: parsedUrl.protocol.replace(':', ''),
      host: parsedUrl.hostname.split('.'),
      path: parsedUrl.pathname.split('/').filter(Boolean),
      query: [...parsedUrl.searchParams.entries()].map(([key, value]) => ({ key, value })),
    };
  } catch {
    return rawUrl;
  }
}

function toPostmanCollection(entries: RequestHistoryEntry[]): PostmanCollectionDefinition {
  return {
    info: {
      name: 'PostAIS request history',
      schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
    },
    item: entries.map((entry) => ({
      name: entry.name,
      request: {
        method: entry.method,
        header: Object.entries(entry.headers).map(([key, value]) => ({ key, value })),
        body:
          entry.method === 'POST'
            ? {
                mode: 'raw',
                raw: typeof entry.body === 'string' ? entry.body : formatJson(entry.body ?? {}),
              }
            : {
                mode: 'raw',
                raw: '',
              },
        url: buildPostmanUrlDefinition(entry.url),
      },
    })),
  };
}

function fromPostmanCollection(collection: PostmanCollectionDefinition): RequestHistoryEntry[] {
  return flattenPostmanItems(collection.item).flatMap((item) => {
      if (!item.request) {
        return [];
      }

      const method = String(item.request.method ?? '').toUpperCase();
      if (!isHttpMethod(method)) {
        return [];
      }

      const rawUrl = resolvePostmanUrlDefinition(item.request.url);
      if (!rawUrl) {
        return [];
      }

      const headers = Object.fromEntries(
        (item.request.header ?? [])
          .filter((header) => header.key)
          .map((header) => [String(header.key), String(header.value ?? '')]),
      );

      const parsedBody = parseImportedBody(item.request.body?.raw ?? '');

      return [{
        id: createHistoryId(),
        name: deriveRequestName(method, rawUrl, item.name),
        origin: 'collection-import',
        sentAt: new Date().toISOString(),
        method,
        url: rawUrl,
        headers,
        query: extractQueryMap(rawUrl, typeof item.request.url === 'string' ? undefined : item.request.url),
        bodyMode: method === 'POST' ? parsedBody.bodyMode : 'RAW',
        body: method === 'POST' ? parsedBody.body : undefined,
        statusText: 'Importado',
      } satisfies RequestHistoryEntry];
    });
}

function parseJsonInput(source: string, label: string): unknown {
  try {
    return JSON.parse(source);
  } catch (error) {
    throw new Error(`${label} no es un JSON valido: ${error instanceof Error ? error.message : 'error desconocido'}`);
  }
}

function normalizeStringMap(value: unknown, label: string): Record<string, string> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${label} debe ser un objeto JSON clave/valor.`);
  }

  return Object.fromEntries(Object.entries(value).map(([key, entryValue]) => [key, String(entryValue ?? '')]));
}

function coerceScalar(value: string): string | number | boolean | null {
  const normalized = value.trim();

  if (normalized === '') {
    return '';
  }

  if (normalized === 'true') {
    return true;
  }

  if (normalized === 'false') {
    return false;
  }

  if (normalized === 'null') {
    return null;
  }

  const numericValue = Number(normalized);

  if (!Number.isNaN(numericValue) && /^-?\d+(\.\d+)?$/.test(normalized)) {
    return numericValue;
  }

  return value;
}

function applyStringTemplate(input: string, fields: Record<string, string>, mode: TemplateMode): string {
  return input.replace(genericPlaceholderPattern, (_match, rawToken: string) => {
    const token = rawToken.trim();

    if (token.startsWith('secret:')) {
      return mode === 'mask-secrets' ? `[secret:${token.slice(7).trim()}]` : `{{${token}}}`;
    }

    return fields[token] ?? '';
  });
}

function applyValueTemplate(value: unknown, fields: Record<string, string>, mode: TemplateMode): unknown {
  if (typeof value === 'string') {
    const placeholderMatch = value.match(exactPlaceholderPattern);

    if (placeholderMatch) {
      const token = placeholderMatch[1].trim();

      if (token.startsWith('secret:')) {
        return mode === 'mask-secrets' ? `[secret:${token.slice(7).trim()}]` : `{{${token}}}`;
      }

      return coerceScalar(fields[token] ?? '');
    }

    return applyStringTemplate(value, fields, mode);
  }

  if (Array.isArray(value)) {
    return value.map((entry) => applyValueTemplate(entry, fields, mode));
  }

  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, entryValue]) => [key, applyValueTemplate(entryValue, fields, mode)]));
  }

  return value;
}

function extractPlaceholders(...sources: string[]): string[] {
  const tokens = new Set<string>();

  sources.forEach((source) => {
    Array.from(source.matchAll(genericPlaceholderPattern)).forEach((match) => {
      const token = match[1].trim();
      if (!token.startsWith('secret:')) {
        tokens.add(token);
      }
    });
  });

  return [...tokens].sort();
}

function buildFieldMap(cells: string[], headers: string[] | null): Record<string, string> {
  if (headers && headers.length > 0) {
    return Object.fromEntries(headers.map((header, index) => [header, cells[index] ?? '']));
  }

  return Object.fromEntries(cells.map((cell, index) => [`col${index + 1}`, cell]));
}

function buildRawBody(cells: string[], delimiter: string): string {
  return cells.join(delimiter);
}

function delay(ms: number) {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function toVisualValue(value: unknown): string {
  if (value === null || value === undefined) {
    return '-';
  }

  if (typeof value === 'string') {
    return value;
  }

  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }

  if (Array.isArray(value)) {
    return value.length > 0 ? `${value.length} item(s)` : '[]';
  }

  if (typeof value === 'object') {
    return '{...}';
  }

  return String(value);
}

function extractVisualPairs(value: unknown): Array<{ key: string; value: string }> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return [];
  }

  return Object.entries(value)
    .slice(0, 10)
    .map(([key, item]) => ({ key, value: toVisualValue(item) }));
}

function normalizeSecretKey(value: string): string {
  return value.trim().toUpperCase();
}

function hasUsernameSecretSignal(key: string): boolean {
  return /(user(name)?|usuario|login|mail|email)/i.test(key);
}

function hasPasswordSecretSignal(key: string): boolean {
  return /(pass(word)?|pwd|contrasena|contraseña|secret|credential)/i.test(key);
}

function scoreSecretForRole(key: string, targetRole: 'username' | 'password'): number {
  const hasUserSignal = hasUsernameSecretSignal(key);
  const hasPassSignal = hasPasswordSecretSignal(key);

  if (targetRole === 'username') {
    if (hasUserSignal && !hasPassSignal) {
      return 3;
    }
    if (hasUserSignal) {
      return 1;
    }
    if (hasPassSignal) {
      return -2;
    }
    return 0;
  }

  if (hasPassSignal && !hasUserSignal) {
    return 3;
  }
  if (hasPassSignal) {
    return 1;
  }
  if (hasUserSignal) {
    return -2;
  }
  return 0;
}

function getSecretsSortedForRole(available: string[], targetRole: 'username' | 'password'): string[] {
  return [...available].sort((left, right) => {
    const byScore = scoreSecretForRole(right, targetRole) - scoreSecretForRole(left, targetRole);
    if (byScore !== 0) {
      return byScore;
    }

    return left.localeCompare(right);
  });
}

function resolveApplicableBasicAuthSecretPair(available: string[]): { usernameKey: string; passwordKey: string } {
  const userSorted = getSecretsSortedForRole(available, 'username');
  const passSorted = getSecretsSortedForRole(available, 'password');
  const preferredUser = userSorted[0] ?? '';
  const preferredPass = passSorted.find((key) => key !== preferredUser) ?? '';

  if (
    preferredUser
    && preferredPass
    && scoreSecretForRole(preferredUser, 'username') > 0
    && scoreSecretForRole(preferredPass, 'password') > 0
  ) {
    return {
      usernameKey: preferredUser,
      passwordKey: preferredPass,
    };
  }

  return {
    usernameKey: '',
    passwordKey: '',
  };
}

function getNextSecretNameSuggestion(available: string[]): string {
  const hasUserSecret = available.some((key) => hasUsernameSecretSignal(key));
  const hasPasswordSecret = available.some((key) => hasPasswordSecretSignal(key));

  if (!hasUserSecret) {
    return 'USERNAME';
  }

  if (!hasPasswordSecret) {
    return 'PASSWORD';
  }

  return '';
}

function triggerTextDownload(content: string, filename: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');

  link.href = objectUrl;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);

  window.setTimeout(() => {
    URL.revokeObjectURL(objectUrl);
  }, 1200);
}

function triggerJsonDownload(content: string, filename: string): void {
  triggerTextDownload(content, filename, 'application/json');
}

function escapeCsvCell(value: string): string {
  return /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

function buildCsvFromRows(columns: string[], rows: Array<Record<string, string>>, hasHeaderRow: boolean): string {
  const lines = rows.map((row) => columns.map((column) => escapeCsvCell(row[column] ?? '')).join(','));
  if (!hasHeaderRow) {
    return lines.join('\r\n');
  }

  const header = columns.map(escapeCsvCell).join(',');
  return [header, ...lines].join('\r\n');
}

// Reprocessable file: only the original columns, matching the imported file structure exactly
// (no diagnostic columns and no header row unless the source file had one).
function buildFailedRowsCsv(baseColumns: string[], hasHeaderRow: boolean, failedRequests: BatchRequestEntry[]): string {
  const sortedRequests = [...failedRequests].sort((left, right) => left.rowNumber - right.rowNumber);
  return buildCsvFromRows(baseColumns, sortedRequests.map((request) => request.fields), hasHeaderRow);
}

function buildSourceFileCsv(baseColumns: string[], hasHeaderRow: boolean, requests: BatchRequestEntry[]): string {
  const sortedRequests = [...requests].sort((left, right) => left.rowNumber - right.rowNumber);
  return buildCsvFromRows(baseColumns, sortedRequests.map((request) => request.fields), hasHeaderRow);
}

function sortFavoriteRequestEntries(entries: FavoriteRequestEntry[]): FavoriteRequestEntry[] {
  return [...entries].sort((left, right) => {
    const byEnvironment = compareFavoriteEnvironment(left.environment, right.environment);
    if (byEnvironment !== 0) {
      return byEnvironment;
    }

    const byMethod = compareHttpMethod(left.method, right.method);
    if (byMethod !== 0) {
      return byMethod;
    }

    const byName = left.name.localeCompare(right.name);
    if (byName !== 0) {
      return byName;
    }

    return left.url.localeCompare(right.url);
  });
}

function sortHistoryEntries(entries: RequestHistoryEntry[]): RequestHistoryEntry[] {
  return [...entries].sort((left, right) => {
    const byMethod = compareHttpMethod(left.method, right.method);
    if (byMethod !== 0) {
      return byMethod;
    }

    const byName = left.name.localeCompare(right.name);
    if (byName !== 0) {
      return byName;
    }

    return left.url.localeCompare(right.url);
  });
}

function ScrollJumpButtons() {
  const [canScrollUp, setCanScrollUp] = useState(false);
  const [canScrollDown, setCanScrollDown] = useState(false);

  useEffect(() => {
    const update = () => {
      const { scrollHeight, clientHeight } = document.documentElement;
      setCanScrollUp(window.scrollY > 40);
      setCanScrollDown(scrollHeight - clientHeight - window.scrollY > 40);
    };
    const observer = new ResizeObserver(update);
    observer.observe(document.body);
    window.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);
    update();

    return () => {
      observer.disconnect();
      window.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
    };
  }, []);

  return (
    <>
      {canScrollUp ? (
        <button
          type="button"
          className="scroll-jump-button scroll-jump-top"
          onClick={() => window.scrollTo(window.scrollX, 0)}
          title="Ir arriba del todo"
          aria-label="Ir arriba del todo"
        >
          <svg aria-hidden="true" viewBox="0 0 24 24">
            <path d="M6 11l6-6 6 6M6 18l6-6 6 6" />
          </svg>
        </button>
      ) : null}
      {canScrollDown ? (
        <button
          type="button"
          className="scroll-jump-button scroll-jump-bottom"
          onClick={() => window.scrollTo(window.scrollX, document.documentElement.scrollHeight)}
          title="Ir abajo del todo"
          aria-label="Ir abajo del todo"
        >
          <svg aria-hidden="true" viewBox="0 0 24 24">
            <path d="M6 6l6 6 6-6M6 13l6 6 6-6" />
          </svg>
        </button>
      ) : null}
    </>
  );
}

function App() {
  const showFavoriteRequestsSection = false;
  const [activeSection, setActiveSection] = useState<AppSection>('composer');
  const [interfaceMode, setInterfaceMode] = useState<InterfaceMode>('basic');
  const [basicMethodFilterEnabled, setBasicMethodFilterEnabled] = useState(() => {
    try {
      return window.localStorage.getItem(BASIC_METHOD_FILTER_PREF_STORAGE_KEY) === 'true';
    } catch {
      return false;
    }
  });
  const [disabledBasicMethods, setDisabledBasicMethods] = useState<Record<HttpMethod, boolean>>(() => {
    const defaults = { GET: false, POST: false, PATCH: false, PUT: false, DELETE: false } satisfies Record<HttpMethod, boolean>;
    try {
      const stored = JSON.parse(window.localStorage.getItem(BASIC_METHOD_FILTER_PREF_STORAGE_KEY + '.methods') ?? '{}') as Partial<Record<HttpMethod, boolean>>;
      return { ...defaults, ...HTTP_METHOD_ORDER.reduce((current, candidate) => ({ ...current, [candidate]: stored[candidate] === true }), {}) };
    } catch {
      return defaults;
    }
  });
  const [defaultSafetyChecksEnabled, setDefaultSafetyChecksEnabled] = useState(() => {
    try {
      return window.localStorage.getItem(DEFAULT_SAFETY_CHECKS_ENABLED_PREF_KEY) === 'true';
    } catch {
      return false;
    }
  });
  const [defaultSafetyCheckMethods, setDefaultSafetyCheckMethods] = useState<Record<HttpMethod, boolean>>(() => {
    const defaults = { GET: false, POST: false, PATCH: false, PUT: false, DELETE: false } satisfies Record<HttpMethod, boolean>;
    try {
      const stored = JSON.parse(window.localStorage.getItem(DEFAULT_SAFETY_CHECK_METHODS_PREF_KEY) ?? '{}') as Partial<Record<HttpMethod, boolean>>;
      return HTTP_METHOD_ORDER.reduce((current, candidate) => ({ ...current, [candidate]: stored[candidate] === true }), defaults);
    } catch {
      return defaults;
    }
  });
  const [method, setMethod] = useState<HttpMethod>(() => {
    try {
      const stored = window.localStorage.getItem(METHOD_PREF_STORAGE_KEY);
      return isHttpMethod(stored) ? stored : 'POST';
    } catch {
      return 'POST';
    }
  });
  const [bodyMode, setBodyMode] = useState<BodyMode>('RAW');
  const [endpoint, setEndpoint] = useState('https://httpbin.org/anything');
  const [baseEndpoint, setBaseEndpoint] = useState('');
  const [commandEndpoint, setCommandEndpoint] = useState('');
  const [getEndpointTuples, setGetEndpointTuples] = useState<string[]>(['https://httpbin.org/get']);
  const [selectedGetEndpointIndex, setSelectedGetEndpointIndex] = useState(0);
  const [postEndpointTuples, setPostEndpointTuples] = useState<string[]>(['https://httpbin.org/anything']);
  const [selectedPostEndpointIndex, setSelectedPostEndpointIndex] = useState(0);
  const [postEndpointTupleIds, setPostEndpointTupleIds] = useState<string[]>([createHistoryId()]);
  const [getEndpointTupleIds, setGetEndpointTupleIds] = useState<string[]>([createHistoryId()]);
  const [headersText, setHeadersText] = useState(defaultHeaders);
  const [queryText, setQueryText] = useState(defaultQuery);
  const [bodyTemplateText, setBodyTemplateText] = useState(defaultBodyTemplate);
  const [rawBodyText, setRawBodyText] = useState('');
  // Draft RAW for the endpoint being composed in the constructor (null = not composing)
  const [composerDraftRawBody, setComposerDraftRawBody] = useState<string | null>(null);
  const [rawDelimiter, setRawDelimiter] = useState('|');
  const [firstRowAsHeaders, setFirstRowAsHeaders] = useState(false);
  const [rows, setRows] = useState<ImportedRow[]>([]);
  const [selectedRowIndex, setSelectedRowIndex] = useState(0);
  const [fileName, setFileName] = useState('');
  const [importErrors, setImportErrors] = useState<string[]>([]);
  const [results, setResults] = useState<DispatchResult[]>([]);
  const [statusMessage, setStatusMessage] = useState('Importa un Excel o CSV para comenzar.');
  const [savedSecrets, setSavedSecrets] = useState<SecretDescriptor[]>([]);
  const [secretsHydrated, setSecretsHydrated] = useState(false);
  const [secretName, setSecretName] = useState('');
  const [secretScope, setSecretScope] = useState<SecretScope>('temporary');
  const [showSecretValueInput, setShowSecretValueInput] = useState(false);
  const [authorizationScheme, setAuthorizationScheme] = useState<AuthorizationScheme>(() => {
    try {
      const stored = window.localStorage.getItem(AUTHORIZATION_SCHEME_PREF_STORAGE_KEY);
      return stored === 'BASIC' ? 'BASIC' : 'NONE';
    } catch {
      return 'NONE';
    }
  });
  const [basicAuthUsernameSecretKey, setBasicAuthUsernameSecretKey] = useState(() => {
    try {
      return window.localStorage.getItem(BASIC_AUTH_USERNAME_PREF_STORAGE_KEY) ?? '';
    } catch {
      return '';
    }
  });
  const [basicAuthPasswordSecretKey, setBasicAuthPasswordSecretKey] = useState(() => {
    try {
      return window.localStorage.getItem(BASIC_AUTH_PASSWORD_PREF_STORAGE_KEY) ?? '';
    } catch {
      return '';
    }
  });
  const [delayMs, setDelayMs] = useState(0);
  const [timeoutMs, setTimeoutMs] = useState(() => {
    try {
      const stored = Number(window.localStorage.getItem(TIMEOUT_PREF_STORAGE_KEY));
      return Number.isInteger(stored) && stored >= 1000 && stored <= 120000 ? stored : 15000;
    } catch {
      return 15000;
    }
  });
  const [showSecretsMenu, setShowSecretsMenu] = useState(false);
  const [isNightMode, setIsNightMode] = useState(() => {
    try {
      return window.localStorage.getItem(THEME_PREF_STORAGE_KEY) === 'dark';
    } catch {
      return false;
    }
  });
  const [appLanguage, setAppLanguage] = useState<AppLanguage>(() => resolveInitialLanguage());
  const [selectedThemePalette, setSelectedThemePalette] = useState<ThemePaletteId>(() => {
    try {
      const stored = window.localStorage.getItem(THEME_PALETTE_PREF_STORAGE_KEY);
      return isThemePaletteId(stored) ? stored : 'default';
    } catch {
      return 'default';
    }
  });
  const [allowInsecureTls, setAllowInsecureTls] = useState(() => {
    try {
      const stored = window.localStorage.getItem(TLS_PREF_STORAGE_KEY);
      if (stored === null) {
        return true;
      }

      return stored === 'true';
    } catch {
      return true;
    }
  });
  const [stopOnError, setStopOnError] = useState(false);
  const [autoExpandResults, setAutoExpandResults] = useState(() => {
    try {
      return window.localStorage.getItem(AUTO_EXPAND_RESULTS_PREF_STORAGE_KEY) === 'true';
    } catch {
      return false;
    }
  });
  const [autoExpandResultsLimit, setAutoExpandResultsLimit] = useState(() => {
    try {
      const stored = Number(window.localStorage.getItem(AUTO_EXPAND_RESULTS_LIMIT_PREF_STORAGE_KEY));
      return Number.isInteger(stored) && stored > 0 ? Math.min(stored, 100) : 1;
    } catch {
      return 1;
    }
  });
  const [historyScriptCacheHours, setHistoryScriptCacheHours] = useState(() => {
    try {
      const stored = Number(window.localStorage.getItem(HISTORY_SCRIPT_CACHE_HOURS_PREF_STORAGE_KEY));
      return Number.isInteger(stored) && stored > 0 ? Math.min(stored, 8760) : DEFAULT_HISTORY_SCRIPT_CACHE_HOURS;
    } catch {
      return DEFAULT_HISTORY_SCRIPT_CACHE_HOURS;
    }
  });
  const [showImportPanel, setShowImportPanel] = useState(false);
  const [showPreviewPanel, setShowPreviewPanel] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [focusedGetEndpointIndex, setFocusedGetEndpointIndex] = useState<number | null>(null);
  const [hideGetEndpointMatchesByIndex, setHideGetEndpointMatchesByIndex] = useState<Record<number, boolean>>({});
  const [focusedPostEndpointIndex, setFocusedPostEndpointIndex] = useState<number | null>(null);
  const [hidePostEndpointMatchesByIndex, setHidePostEndpointMatchesByIndex] = useState<Record<number, boolean>>({});
  const [isBaseEndpointFocused, setIsBaseEndpointFocused] = useState(false);
  const [isCommandEndpointFocused, setIsCommandEndpointFocused] = useState(false);
  const [hideBaseEndpointMatchesUntilEdit, setHideBaseEndpointMatchesUntilEdit] = useState(false);
  const [hideCommandMatchesUntilEdit, setHideCommandMatchesUntilEdit] = useState(false);
  const [activeBaseEndpointMatchIndex, setActiveBaseEndpointMatchIndex] = useState(-1);
  const [activeCommandMatchIndex, setActiveCommandMatchIndex] = useState(-1);
  const [showSettingsDialog, setShowSettingsDialog] = useState(false);
  const [showFavoriteCommandsListInComposer, setShowFavoriteCommandsListInComposer] = useState(() => {
    try {
      return window.localStorage.getItem(SHOW_COMPOSER_FAVORITES_LIST_PREF_STORAGE_KEY) === 'true';
    } catch {
      return false;
    }
  });
  const [autoCollapseEndpoints, setAutoCollapseEndpoints] = useState(() => {
    try {
      return window.localStorage.getItem(AUTO_COLLAPSE_ENDPOINTS_PREF_STORAGE_KEY) === 'true';
    } catch {
      return false;
    }
  });
  const [autoCollapseEndpointsLimit, setAutoCollapseEndpointsLimit] = useState(() => {
    try {
      const stored = Number(window.localStorage.getItem(AUTO_COLLAPSE_ENDPOINTS_LIMIT_PREF_STORAGE_KEY));
      return Number.isInteger(stored) && stored >= 1 && stored <= 100 ? stored : 5;
    } catch {
      return 5;
    }
  });
  // null = the user has not chosen, so the automatic rule applies
  const [endpointListCollapsedByUser, setEndpointListCollapsedByUser] = useState<Record<'GET' | 'POST', boolean | null>>({ GET: null, POST: null });
  const [openFavoriteLists, setOpenFavoriteLists] = useState({ base: false, commands: false, endpoints: false });
  const [selectedFavoriteCommandIdsOrdered, setSelectedFavoriteCommandIdsOrdered] = useState<string[]>([]);
  const [showFavoriteCommandsSelector, setShowFavoriteCommandsSelector] = useState(false);
  const [expandedGetResponsesByKey, setExpandedGetResponsesByKey] = useState<Record<string, boolean>>({});
  const [expandedResultDetailsByKey, setExpandedResultDetailsByKey] = useState<Record<string, boolean>>({});
  const [dispatchErrors, setDispatchErrors] = useState<string[]>([]);
  const [requestHistory, setRequestHistory] = useState<RequestHistoryEntry[]>(() => loadStoredHistory());
  const [favoriteEndpoints, setFavoriteEndpoints] = useState<FavoriteEndpointEntry[]>(() => loadStoredFavoriteEndpoints());
  const [favoriteBaseEndpoints, setFavoriteBaseEndpoints] = useState<FavoriteBaseEndpointEntry[]>(() => loadStoredFavoriteBaseEndpoints());
  const [favoriteCommands, setFavoriteCommands] = useState<FavoriteCommandEntry[]>(() => loadStoredFavoriteCommands());
  const [favoriteRequests, setFavoriteRequests] = useState<FavoriteRequestEntry[]>(() => loadStoredFavoriteRequests());
  const [favoriteEnvironment, setFavoriteEnvironment] = useState<FavoriteEnvironment>(() => {
    try {
      const stored = window.localStorage.getItem(FAVORITE_ENV_PREF_STORAGE_KEY);
      return isFavoriteEnvironment(stored) ? stored : 'DEV';
    } catch {
      return 'DEV';
    }
  });
  const [showFavoriteBaseCreateForm, setShowFavoriteBaseCreateForm] = useState(false);
  const [showFavoriteCommandCreateForm, setShowFavoriteCommandCreateForm] = useState(false);
  const [editingFavoriteBaseDescriptionId, setEditingFavoriteBaseDescriptionId] = useState<string | null>(null);
  const [editingFavoriteCommandDescriptionId, setEditingFavoriteCommandDescriptionId] = useState<string | null>(null);
  const [favoriteBaseDescriptionDraft, setFavoriteBaseDescriptionDraft] = useState('');
  const [favoriteCommandDescriptionDraft, setFavoriteCommandDescriptionDraft] = useState('');
  const [favoriteBaseEndpointDraft, setFavoriteBaseEndpointDraft] = useState<FavoriteBaseEndpointDraftState>({
    name: '',
    baseUrl: '',
    description: '',
    environment: 'DEV',
  });
  const [favoriteCommandDraft, setFavoriteCommandDraft] = useState<FavoriteCommandDraftState>({
    name: '',
    command: '',
    description: '',
    method: 'GET',
    defaultRawBody: '',
    postResponseScript: '',
  });
  const [historySearch, setHistorySearch] = useState('');
  const [historyMethodFilter, setHistoryMethodFilter] = useState<'ALL' | HttpMethod>('ALL');
  const [historyBatchSearchByEntryId, setHistoryBatchSearchByEntryId] = useState<Record<string, string>>({});
  const [historyBatchSelectedRowByEntryId, setHistoryBatchSelectedRowByEntryId] = useState<Record<string, number>>({});
  const [historyBatchEndpointSelectionByEntryId, setHistoryBatchEndpointSelectionByEntryId] = useState<Record<string, string[]>>({});
  const [favoritesManagementSearch, setFavoritesManagementSearch] = useState('');
  const [favoritesManagementCommandMethodFilter, setFavoritesManagementCommandMethodFilter] = useState<'ALL' | HttpMethod>('ALL');
  const [favoritesManagementEnvironmentFilter, setFavoritesManagementEnvironmentFilter] = useState<'ALL' | FavoriteEnvironment>('ALL');
  const [confirmDialog, setConfirmDialog] = useState<ConfirmDialogState | null>(null);
  const [confirmationInput, setConfirmationInput] = useState('');
  const [descriptionDialog, setDescriptionDialog] = useState<DescriptionDialogState | null>(null);
  const [sampleScriptDialog, setSampleScriptDialog] = useState<SampleScriptDialogState | null>(null);
  const [pathParamValues, setPathParamValues] = useState<Record<string, Record<string, string>>>({});
  const [endpointRuntimeParamsByTupleId, setEndpointRuntimeParamsByTupleId] = useState<Record<string, Record<string, string>>>({});
  const [endpointRawBodiesByTupleId, setEndpointRawBodiesByTupleId] = useState<Record<string, string>>({});
  const [autoRenameDuplicateParams, setAutoRenameDuplicateParams] = useState(false);
  const [endpointParamGroupDialog, setEndpointParamGroupDialog] = useState<EndpointParamGroupDialogState | null>(null);
  const [postResponseColumnNameDrafts, setPostResponseColumnNameDrafts] = useState<Record<string, Record<string, string>>>({});
  const [postResponseColumnOrders, setPostResponseColumnOrders] = useState<Record<string, string[]>>({});
  const [postResponseTableFilters, setPostResponseTableFilters] = useState<Record<string, PostResponseTableFilterState[]>>({});
  const [postResponseTableSorts, setPostResponseTableSorts] = useState<Record<string, PostResponseTableSortState | null>>({});
  const [draggedColumnInfo, setDraggedColumnInfo] = useState<{ scriptId: string; columnKey: string } | null>(null);
  const [descriptionDraft, setDescriptionDraft] = useState('');
  const [showBasicAuthFieldErrors, setShowBasicAuthFieldErrors] = useState(false);
  const [authSelectionSource, setAuthSelectionSource] = useState<AuthSelectionSource>(null);
  const [skipConfirmSessionKeys, setSkipConfirmSessionKeys] = useState<string[]>([]);
  const [skipCurrentDialogForSession, setSkipCurrentDialogForSession] = useState(false);
  const [resultDetailsContextMenu, setResultDetailsContextMenu] = useState<ResultDetailsContextMenuState | null>(null);

  const stopRequestedRef = useRef(false);
  const secretValueRef = useRef<HTMLInputElement | null>(null);
  const fileImportInputRef = useRef<HTMLInputElement | null>(null);
  const sliderRef = useRef<HTMLDivElement | null>(null);
  const resultsPanelRef = useRef<HTMLElement | null>(null);
  const workspacePanelRef = useRef<HTMLElement | null>(null);
  const endpointListRef = useRef<HTMLDivElement | null>(null);
  const composerPanelRef = useRef<HTMLDivElement | null>(null);
  const composerScrollTopRef = useRef(0);
  const pendingScrollRef = useRef<ScrollRequest | null>(null);
  const previousSectionRef = useRef<AppSection>('composer');
  const endpointTupleEditSnapshotRef = useRef<Record<string, string>>({});
  const historyImportInputRef = useRef<HTMLInputElement | null>(null);
  const favoriteRequestsImportInputRef = useRef<HTMLInputElement | null>(null);
  const favoriteBaseEndpointsImportInputRef = useRef<HTMLInputElement | null>(null);
  const favoriteCommandsImportInputRef = useRef<HTMLInputElement | null>(null);
  const pendingConfirmActionRef = useRef<null | (() => void)>(null);
  const descriptionReturnFocusRef = useRef<HTMLElement | null>(null);
  const authBootstrapDoneRef = useRef(false);
  const skipBaseDescriptionBlurRef = useRef(false);
  const skipCommandDescriptionBlurRef = useRef(false);

  const selectedGetEndpoint = getEndpointTuples[selectedGetEndpointIndex] ?? '';
  const focusedGetEndpoint = focusedGetEndpointIndex === null ? '' : (getEndpointTuples[focusedGetEndpointIndex] ?? '');
  const selectedPostEndpoint = postEndpointTuples[selectedPostEndpointIndex] ?? '';
  const focusedPostEndpoint = focusedPostEndpointIndex === null ? '' : (postEndpointTuples[focusedPostEndpointIndex] ?? '');
  const selectedPostEndpointTupleId = postEndpointTupleIds[selectedPostEndpointIndex] ?? '';
  const hasComposerTemplateParams = extractPlaceholders(commandEndpoint, baseEndpoint).length > 0;
  const previewRow = rows[selectedRowIndex] ?? null;
  const previewRawBody = previewRow
    ? (resolveRawBodyForEndpoint(selectedPostEndpoint || endpoint).trim()
      ? applyStringTemplate(resolveRawBodyForEndpoint(selectedPostEndpoint || endpoint), previewRow.fields, 'mask-secrets')
      : buildRawBody(previewRow.cells, rawDelimiter))
    : '';
  const savedSecretKeys = useMemo(() => savedSecrets.map((secret) => secret.key), [savedSecrets]);
  const usernameSecretOptions = useMemo(() => getSecretsSortedForRole(savedSecretKeys, 'username'), [savedSecretKeys]);
  const passwordSecretOptions = useMemo(() => getSecretsSortedForRole(savedSecretKeys, 'password'), [savedSecretKeys]);
  const normalizedBaseEndpoint = normalizeFavoriteBaseEndpoint(baseEndpoint);
  const normalizedCommandEndpoint = normalizeFavoriteCommand(commandEndpoint);
  const composedEndpoint = useMemo(
    () => buildEndpointFromBaseAndCommand(normalizedBaseEndpoint, normalizedCommandEndpoint),
    [normalizedBaseEndpoint, normalizedCommandEndpoint],
  );
  const contextualFavoriteEndpoints = useMemo(
    () => favoriteEndpoints.filter((entry) => entry.environment === favoriteEnvironment && entry.method === method),
    [favoriteEndpoints, favoriteEnvironment, method],
  );
  const contextualFavoriteBaseEndpoints = useMemo(
    () => favoriteBaseEndpoints.filter((entry) => entry.environment === favoriteEnvironment),
    [favoriteBaseEndpoints, favoriteEnvironment],
  );
  const contextualFavoriteCommands = useMemo(
    () => favoriteCommands.filter((entry) => entry.method === method),
    [favoriteCommands, method],
  );
  const getFavoriteCommands = useMemo(
    () => favoriteCommands.filter((entry) => entry.method === 'GET'),
    [favoriteCommands],
  );
  const availableFavoriteEnvironments = useMemo(() => {
    const environments = new Set<FavoriteEnvironment>([
      ...favoriteEndpoints.map((entry) => entry.environment),
      ...favoriteBaseEndpoints.map((entry) => entry.environment),
      ...favoriteRequests.map((entry) => entry.environment),
    ]);
    return (['DEV', 'PROD', 'QA'] as FavoriteEnvironment[]).filter((environment) => environments.has(environment));
  }, [favoriteBaseEndpoints, favoriteEndpoints, favoriteRequests]);
  const dominantFavoriteEnvironment = useMemo(() => {
    const counts: Record<FavoriteEnvironment, number> = { DEV: 0, QA: 0, PROD: 0 };
    [...favoriteEndpoints, ...favoriteBaseEndpoints, ...favoriteRequests].forEach((entry) => {
      counts[entry.environment] += 1;
    });

    if (counts.PROD >= counts.DEV && counts.PROD >= counts.QA) {
      return 'prod';
    }
    if (counts.DEV >= counts.QA) {
      return 'dev';
    }
    return 'qa';
  }, [favoriteBaseEndpoints, favoriteEndpoints, favoriteRequests]);

  useEffect(() => {
    if (favoritesManagementEnvironmentFilter !== 'ALL' && !availableFavoriteEnvironments.includes(favoritesManagementEnvironmentFilter)) {
      setFavoritesManagementEnvironmentFilter('ALL');
    }
  }, [availableFavoriteEnvironments, favoritesManagementEnvironmentFilter]);

  const selectedThemePaletteOption = useMemo(
    () => THEME_PALETTE_OPTIONS.find((palette) => palette.id === selectedThemePalette) ?? THEME_PALETTE_OPTIONS[0],
    [selectedThemePalette],
  );
  const appLanguageOptions = useMemo(() => listSupportedLanguages(), []);
  const t = (text: string) => translateUiText(appLanguage, text);

  const endpointListKey = method === 'GET' ? 'GET' : 'POST';
  const endpointTupleCount = method === 'GET' ? getEndpointTuples.length : postEndpointTuples.length;
  const isEndpointListCollapsed = endpointTupleCount > 1
    && (endpointListCollapsedByUser[endpointListKey] ?? (autoCollapseEndpoints && endpointTupleCount > autoCollapseEndpointsLimit));
  const isFilteringFavorites = favoritesManagementSearch.trim() !== '';

  useEffect(() => {
    setEndpointListCollapsedByUser((current) => ({
      GET: getEndpointTuples.length > 1 ? current.GET : null,
      POST: postEndpointTuples.length > 1 ? current.POST : null,
    }));
  }, [getEndpointTuples.length, postEndpointTuples.length]);

  useLayoutEffect(() => {
    const enteredSection = previousSectionRef.current !== activeSection;
    previousSectionRef.current = activeSection;
    const request: ScrollRequest | null = pendingScrollRef.current
      ?? (enteredSection ? { kind: activeSection === 'composer' ? 'list' : 'top' } : null);
    if (!request) {
      return;
    }
    pendingScrollRef.current = null;

    if (request.kind === 'top') {
      workspacePanelRef.current?.scrollIntoView({ block: 'start' });
    } else if (request.kind === 'restore') {
      window.scrollTo(window.scrollX, request.top);
    } else if (request.kind === 'anchor') {
      const composerTop = composerPanelRef.current?.getBoundingClientRect().top;
      if (composerTop !== undefined) {
        window.scrollBy(0, composerTop - request.top);
      }
    } else if (request.kind === 'list') {
      endpointListRef.current?.closest('.endpoint-config-panel')?.scrollIntoView({ block: 'start' });
    } else if (request.kind === 'tuple') {
      const row = endpointListRef.current?.querySelector(`[data-tuple-index="${request.index}"]`);
      if (!row && isEndpointListCollapsed) {
        pendingScrollRef.current = request;
        setEndpointListCollapsedByUser((current) => ({ ...current, [endpointListKey]: false }));
        return;
      }
      row?.scrollIntoView({ block: 'center' });
    } else if (request.kind === 'replaced' || isEndpointListCollapsed) {
      const row = endpointListRef.current?.lastElementChild;
      const rect = row?.getBoundingClientRect();
      if (rect && (rect.top < 0 || rect.bottom > window.innerHeight / 2)) {
        row?.scrollIntoView({ block: 'start' });
      }
    }
  });

  function keepComposerInPlace() {
    const top = composerPanelRef.current?.getBoundingClientRect().top;
    pendingScrollRef.current = top === undefined ? null : { kind: 'anchor', top };
  }

  function openSection(section: AppSection) {
    if (activeSection === 'composer' && section !== 'composer') {
      composerScrollTopRef.current = window.scrollY;
    }

    if (section === activeSection) {
      if (section !== 'composer') {
        workspacePanelRef.current?.scrollIntoView({ block: 'start' });
      }
      return;
    }

    if (section === 'composer') {
      pendingScrollRef.current = { kind: 'restore', top: composerScrollTopRef.current };
    }
    setActiveSection(section);
  }

  function renderFavoriteListTitle(list: keyof typeof openFavoriteLists, title: string, isOpen: boolean, isForcedOpen = false) {
    return (
      <h2>
        <button
          type="button"
          className="favorites-list-toggle"
          onClick={() => setOpenFavoriteLists((current) => ({ ...current, [list]: !current[list] }))}
          aria-expanded={isOpen}
          disabled={isForcedOpen}
        >
          <span className={`menu-arrow ${isOpen ? 'open' : ''}`} aria-hidden="true">▶</span>
          {title}
        </button>
      </h2>
    );
  }

  function renderEndpointListToggle() {
    if (endpointTupleCount < 2) {
      return null;
    }

    return (
      <button
        type="button"
        className="ghost-button endpoint-list-toggle"
        onClick={() => setEndpointListCollapsedByUser((current) => ({ ...current, [endpointListKey]: !isEndpointListCollapsed }))}
        aria-expanded={!isEndpointListCollapsed}
      >
        <span className={`menu-arrow ${isEndpointListCollapsed ? '' : 'open'}`} aria-hidden="true">▶</span>
        {isEndpointListCollapsed ? t('Mostrar endpoints anteriores') : t('Plegar endpoints anteriores')} ({endpointTupleCount - 1})
      </button>
    );
  }
  const visibleMethodOptions = interfaceMode === 'basic' && basicMethodFilterEnabled
    ? HTTP_METHOD_ORDER.filter((candidateMethod) => !disabledBasicMethods[candidateMethod])
    : HTTP_METHOD_ORDER;

  useEffect(() => {
    if (interfaceMode === 'basic' && basicMethodFilterEnabled && disabledBasicMethods[method]) {
      const fallbackMethod = visibleMethodOptions[0];
      if (fallbackMethod) {
        setMethod(fallbackMethod);
      }
    }
  }, [basicMethodFilterEnabled, disabledBasicMethods, interfaceMode, method, visibleMethodOptions]);
  const baseEndpointMatches = useMemo(
    () => getMatchingFavoriteBaseEndpoints(baseEndpoint, contextualFavoriteBaseEndpoints),
    [baseEndpoint, contextualFavoriteBaseEndpoints],
  );
  const commandMatches = useMemo(
    () => getMatchingFavoriteCommands(commandEndpoint, contextualFavoriteCommands),
    [commandEndpoint, contextualFavoriteCommands],
  );
  const hasVisibleBaseEndpointMatches = useMemo(() => (
    isBaseEndpointFocused
    && !hideBaseEndpointMatchesUntilEdit
    && baseEndpointMatches.length > 0
  ), [
    isBaseEndpointFocused,
    hideBaseEndpointMatchesUntilEdit,
    baseEndpointMatches,
  ]);
  const hasVisibleCommandMatches = useMemo(() => (
    isCommandEndpointFocused
    && !hideCommandMatchesUntilEdit
    && commandMatches.length > 0
  ), [
    isCommandEndpointFocused,
    hideCommandMatchesUntilEdit,
    commandMatches,
  ]);
  const isComposerSuggestionsVisible = hasVisibleBaseEndpointMatches || hasVisibleCommandMatches;
  const selectedFavoriteCommandsOrdered = useMemo(
    () => selectedFavoriteCommandIdsOrdered
      .map((id) => contextualFavoriteCommands.find((entry) => entry.id === id) ?? null)
      .filter((entry): entry is FavoriteCommandEntry => entry !== null),
    [contextualFavoriteCommands, selectedFavoriteCommandIdsOrdered],
  );
  const composedEndpointsFromSelection = useMemo(() => {
    if (!normalizedBaseEndpoint) {
      return [];
    }

    if (selectedFavoriteCommandsOrdered.length > 0) {
      return selectedFavoriteCommandsOrdered
        .map((entry) => buildEndpointFromBaseAndCommand(normalizedBaseEndpoint, entry.command))
        .filter((value): value is string => value.trim() !== '');
    }

    if (!normalizedCommandEndpoint) {
      return [];
    }

    const singleComposed = buildEndpointFromBaseAndCommand(normalizedBaseEndpoint, normalizedCommandEndpoint);
    return singleComposed ? [singleComposed] : [];
  }, [normalizedBaseEndpoint, normalizedCommandEndpoint, selectedFavoriteCommandsOrdered]);
  const canApplyComposedEndpoints = composedEndpointsFromSelection.length > 0;
  const postEndpointMatches = useMemo(
    () => getMatchingFavoriteEndpoints(focusedPostEndpoint, favoriteEndpoints.filter((entry) => entry.environment === favoriteEnvironment && entry.method === 'POST')),
    [favoriteEndpoints, favoriteEnvironment, focusedPostEndpoint],
  );
  const getEndpointMatches = useMemo(
    () => getMatchingFavoriteEndpoints(focusedGetEndpoint, favoriteEndpoints.filter((entry) => entry.environment === favoriteEnvironment && entry.method === 'GET')),
    [favoriteEndpoints, favoriteEnvironment, focusedGetEndpoint],
  );
  const filteredFavoriteEndpoints = useMemo(
    () => favoriteEndpoints
      .filter((entry) => favoritesManagementEnvironmentFilter === 'ALL' || entry.environment === favoritesManagementEnvironmentFilter)
      .filter((entry) => {
        const searchable = [entry.name, entry.url, entry.description, entry.environment, entry.method].join(' ').toLowerCase();
        return favoritesManagementSearch.toLowerCase().split(/\s+/).every((token) => searchable.includes(token));
      })
      .sort((left, right) => {
        const byEnvironment = compareFavoriteEnvironment(left.environment, right.environment);
        if (byEnvironment !== 0) {
          return byEnvironment;
        }

        const byMethod = left.method.localeCompare(right.method);
        if (byMethod !== 0) {
          return byMethod;
        }

        return left.name.localeCompare(right.name);
      }),
    [favoriteEndpoints, favoritesManagementEnvironmentFilter, favoritesManagementSearch],
  );
  const filteredFavoriteBaseEndpointsForManagement = useMemo(() => {
    const normalizedQuery = favoritesManagementSearch.trim().toLowerCase();
    const queryTokens = normalizedQuery.split(/\s+/).filter((token) => token.length > 0);

    const matchesTokens = (value: string) => queryTokens.every((token) => value.includes(token));

    return favoriteBaseEndpoints
      .filter((entry) => favoritesManagementEnvironmentFilter === 'ALL' || entry.environment === favoritesManagementEnvironmentFilter)
      .filter((entry) => {
        if (queryTokens.length === 0) {
          return true;
        }

        const searchable = [entry.name, entry.baseUrl, entry.description, entry.environment]
          .join(' ')
          .toLowerCase();
        return matchesTokens(searchable);
      })
      .sort((left, right) => left.name.localeCompare(right.name));
  }, [favoriteBaseEndpoints, favoritesManagementEnvironmentFilter, favoritesManagementSearch]);
  const filteredFavoriteCommandsForManagement = useMemo(() => {
    const normalizedQuery = favoritesManagementSearch.trim().toLowerCase();
    const queryTokens = normalizedQuery.split(/\s+/).filter((token) => token.length > 0);

    const matchesTokens = (value: string) => queryTokens.every((token) => value.includes(token));

    return favoriteCommands
      .filter((entry) => favoritesManagementCommandMethodFilter === 'ALL' || entry.method === favoritesManagementCommandMethodFilter)
      .filter((entry) => {
        if (queryTokens.length === 0) {
          return true;
        }

        const searchable = [entry.name, entry.command, entry.description, entry.method]
          .join(' ')
          .toLowerCase();
        return matchesTokens(searchable);
      })
      .sort((left, right) => {
        const byMethod = compareHttpMethod(left.method, right.method);
        if (byMethod !== 0) {
          return byMethod;
        }

        return left.name.localeCompare(right.name);
      });
  }, [favoriteCommands, favoritesManagementCommandMethodFilter, favoritesManagementSearch]);
  const savedSecretsByKey = useMemo(
    () => Object.fromEntries(savedSecrets.map((secret) => [secret.key, secret.scope] as const)),
    [savedSecrets],
  );
  const csvColumns = rows[0] ? Object.keys(rows[0].fields) : [];

  const filteredHistory = useMemo(
    () =>
      requestHistory.filter((entry) => {
        const matchesMethod = historyMethodFilter === 'ALL' || entry.method === historyMethodFilter;
        if (!matchesMethod) {
          return false;
        }

        const query = historySearch.trim().toLowerCase();
        if (!query) {
          return true;
        }

        return [entry.name, entry.url, entry.finalUrl ?? '', entry.statusText ?? '', entry.errorDetail ?? '']
          .some((value) => value.toLowerCase().includes(query));
      }),
    [historyMethodFilter, historySearch, requestHistory],
  );

  const filteredFavoriteRequests = useMemo(
    () =>
      favoriteRequests
        .filter((entry) => entry.method === method)
        .filter((entry) => favoritesManagementEnvironmentFilter === 'ALL' || entry.environment === favoritesManagementEnvironmentFilter)
        .sort((left, right) => {
          const byEnvironment = compareFavoriteEnvironment(left.environment, right.environment);
          if (byEnvironment !== 0) {
            return byEnvironment;
          }

          const byMethod = left.method.localeCompare(right.method);
          if (byMethod !== 0) {
            return byMethod;
          }

          return left.name.localeCompare(right.name);
        }),
    [favoriteRequests, favoritesManagementEnvironmentFilter, method],
  );

  const expectedVariables = useMemo(
    () =>
      method === 'GET'
        ? []
        :
      extractPlaceholders(
        selectedPostEndpoint || endpoint,
        headersText,
        queryText,
        ...(bodyMode === 'JSON' ? [bodyTemplateText] : []),
        ...(bodyMode === 'RAW' ? [resolveRawBodyForEndpoint(selectedPostEndpoint || endpoint)] : []),
      ),
    [bodyMode, bodyTemplateText, endpoint, headersText, method, queryText, rawBodyText, selectedPostEndpoint],
  );

  const preflightIssues = useMemo(() => {
    const issues: string[] = [];

    const currentEndpoint = method === 'GET' ? selectedGetEndpoint : (selectedPostEndpoint || endpoint);
    if (!currentEndpoint.trim()) {
      issues.push('Falta definir un endpoint.');
    }

    if (method !== 'GET' && bodyMode === 'RAW' && rows.length === 0 && resolveRawBodyForEndpoint(currentEndpoint).trim() === '') {
      issues.push('Se enviara POST con body RAW vacio (sin CSV y sin contenido manual).');
    }

    if (method !== 'GET' && bodyMode === 'JSON') {
      try {
        parseJsonInput(bodyTemplateText, 'El body');
      } catch (error) {
        issues.push(error instanceof Error ? error.message : 'El body JSON no es valido.');
      }
    }

    if (method !== 'GET') {
      try {
        parseJsonInput(headersText, 'Las cabeceras');
      } catch (error) {
        issues.push(error instanceof Error ? error.message : 'Las cabeceras no son validas.');
      }

      try {
        parseJsonInput(queryText, 'Los query params');
      } catch (error) {
        issues.push(error instanceof Error ? error.message : 'Los query params no son validos.');
      }
    }

    if (authorizationScheme === 'BASIC' && (!basicAuthUsernameSecretKey || !basicAuthPasswordSecretKey)) {
      issues.push('Basic Auth necesita Username y Password privados.');
    }

    return issues;
  }, [authorizationScheme, basicAuthPasswordSecretKey, basicAuthUsernameSecretKey, bodyMode, bodyTemplateText, endpoint, headersText, method, queryText, rawBodyText, rows.length, selectedGetEndpoint, selectedPostEndpoint]);

  const preflightStatus = useMemo<PreflightStatusSummary>(() => {
    const warningIssues = preflightIssues.filter((issue) => issue.includes('body RAW vacio'));
    const blockingIssues = preflightIssues.filter((issue) => !issue.includes('body RAW vacio'));

    if (blockingIssues.length > 0) {
      return {
        tone: 'error',
        label: `${blockingIssues.length} error(es)` ,
        helperText: 'Hay problemas bloqueantes que debes corregir antes del envio.',
        blockingIssues,
        warningIssues,
      };
    }

    if (warningIssues.length > 0) {
      return {
        tone: 'warning',
        label: `${warningIssues.length} aviso(s)`,
        helperText: 'Puedes enviar, pero conviene revisar los avisos detectados.',
        blockingIssues,
        warningIssues,
      };
    }

    return {
      tone: 'success',
      label: 'Lista para enviar',
      helperText: 'La configuracion actual no muestra errores obvios antes del envio.',
      blockingIssues,
      warningIssues,
    };
  }, [preflightIssues]);

  useEffect(() => {
    if (!window.postais?.listSecrets) {
      setSecretsHydrated(true);
      return;
    }

    window.postais.listSecrets()
      .then(setSavedSecrets)
      .catch(() => {
        setSavedSecrets([]);
      })
      .finally(() => {
        setSecretsHydrated(true);
      });
  }, []);

  useEffect(() => {
    if (!secretsHydrated) {
      return;
    }

    const applicablePair = resolveApplicableBasicAuthSecretPair(savedSecretKeys);
    const hasPersistedBasicPair = authorizationScheme === 'BASIC'
      && basicAuthUsernameSecretKey !== ''
      && basicAuthPasswordSecretKey !== ''
      && savedSecretKeys.includes(basicAuthUsernameSecretKey)
      && savedSecretKeys.includes(basicAuthPasswordSecretKey);

    if (!authBootstrapDoneRef.current) {
      authBootstrapDoneRef.current = true;

      if (hasPersistedBasicPair) {
        setAuthSelectionSource('auto');
        return;
      }

      if (applicablePair.usernameKey && applicablePair.passwordKey) {
        setAuthorizationScheme('BASIC');
        setBasicAuthUsernameSecretKey(applicablePair.usernameKey);
        setBasicAuthPasswordSecretKey(applicablePair.passwordKey);
        setAuthSelectionSource('auto');
      } else {
        setInterfaceMode('advanced');
      }

      return;
    }

    if (savedSecretKeys.length === 0) {
      setBasicAuthUsernameSecretKey('');
      setBasicAuthPasswordSecretKey('');
      return;
    }

    if (!basicAuthUsernameSecretKey || !savedSecretKeys.includes(basicAuthUsernameSecretKey)) {
      setBasicAuthUsernameSecretKey(applicablePair.usernameKey);
    }

    if (!basicAuthPasswordSecretKey || !savedSecretKeys.includes(basicAuthPasswordSecretKey)) {
      setBasicAuthPasswordSecretKey(applicablePair.passwordKey);
    }

    if (authorizationScheme === 'BASIC' && applicablePair.usernameKey && applicablePair.passwordKey) {
      setAuthSelectionSource('auto');
    }
  }, [authorizationScheme, basicAuthPasswordSecretKey, basicAuthUsernameSecretKey, savedSecretKeys, secretsHydrated]);

  useEffect(() => {
    if (authorizationScheme !== 'BASIC' || !basicAuthUsernameSecretKey || !basicAuthPasswordSecretKey) {
      return;
    }

    try {
      window.localStorage.setItem(AUTHORIZATION_SCHEME_PREF_STORAGE_KEY, 'BASIC');
      window.localStorage.setItem(BASIC_AUTH_USERNAME_PREF_STORAGE_KEY, basicAuthUsernameSecretKey);
      window.localStorage.setItem(BASIC_AUTH_PASSWORD_PREF_STORAGE_KEY, basicAuthPasswordSecretKey);
    } catch {
      // Ignore persistence failures (private mode / restricted storage).
    }
  }, [authorizationScheme, basicAuthPasswordSecretKey, basicAuthUsernameSecretKey]);

  useEffect(() => {
    if (!secretsHydrated) {
      return;
    }

    if (secretName.trim() !== '') {
      return;
    }

    setSecretName(getNextSecretNameSuggestion(savedSecretKeys));
  }, [savedSecretKeys, secretName, secretsHydrated]);

  useEffect(() => {
    if (!sliderRef.current) {
      return;
    }

    const card = sliderRef.current.querySelector<HTMLElement>(`[data-row-card='${selectedRowIndex}']`);
    card?.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
  }, [selectedRowIndex, rows.length]);

  useEffect(() => {
    try {
      window.localStorage.setItem(TLS_PREF_STORAGE_KEY, allowInsecureTls ? 'true' : 'false');
    } catch {
      // Ignore persistence failures (private mode / restricted storage).
    }
  }, [allowInsecureTls]);

  useEffect(() => {
    try {
      window.localStorage.setItem(TIMEOUT_PREF_STORAGE_KEY, String(timeoutMs));
    } catch {
      // Ignore persistence failures (private mode / restricted storage).
    }
  }, [timeoutMs]);

  useEffect(() => {
    try {
      window.localStorage.setItem(AUTO_EXPAND_RESULTS_PREF_STORAGE_KEY, autoExpandResults ? 'true' : 'false');
      window.localStorage.setItem(AUTO_EXPAND_RESULTS_LIMIT_PREF_STORAGE_KEY, String(autoExpandResultsLimit));
    } catch {
      // Ignore persistence failures (private mode / restricted storage).
    }
  }, [autoExpandResults, autoExpandResultsLimit]);

  useEffect(() => {
    try {
      window.localStorage.setItem(HISTORY_SCRIPT_CACHE_HOURS_PREF_STORAGE_KEY, String(historyScriptCacheHours));
    } catch {
      // Ignore persistence failures (private mode / restricted storage).
    }

    const purgeExpiredScriptCache = () => {
      const expiryMs = historyScriptCacheHours * 3600000;
      setRequestHistory((current) => {
        let changed = false;
        const next = current.map((entry) => {
          if (entry.scriptOutput === undefined) {
            return entry;
          }

          const sentAtMs = Date.parse(entry.sentAt);
          if (Number.isNaN(sentAtMs) || Date.now() - sentAtMs <= expiryMs) {
            return entry;
          }

          changed = true;
          const { scriptOutput: _output, scriptCommandId: _id, scriptCommandLabel: _label, ...rest } = entry;
          return rest;
        });

        return changed ? next : current;
      });
    };

    purgeExpiredScriptCache();
    const timerId = window.setInterval(purgeExpiredScriptCache, 300000);
    return () => window.clearInterval(timerId);
  }, [historyScriptCacheHours]);

  useEffect(() => {
    if (!autoExpandResults || results.length === 0 || results.length > autoExpandResultsLimit) {
      setExpandedResultDetailsByKey({});
      return;
    }

    setExpandedResultDetailsByKey(Object.fromEntries(
      results.map((result) => [`result-${result.requestPreview.url}-${result.rowNumber}`, true]),
    ));
  }, [autoExpandResults, autoExpandResultsLimit, results]);

  useEffect(() => {
    const theme = isNightMode ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', theme);
    document.documentElement.setAttribute('data-theme-palette', selectedThemePalette);

    try {
      window.localStorage.setItem(THEME_PREF_STORAGE_KEY, theme);
      window.localStorage.setItem(THEME_PALETTE_PREF_STORAGE_KEY, selectedThemePalette);
    } catch {
      // Ignore persistence failures (private mode / restricted storage).
    }

    const overlayColor = isNightMode ? '#07091c' : '#1b1f5c';
    const symbolColor = isNightMode ? '#c8d0ff' : '#e8ecff';
    const postais = (window as Window & typeof globalThis & { postais?: { setTitleBarOverlay?: (o: object) => void } }).postais;
    postais?.setTitleBarOverlay?.({ color: overlayColor, symbolColor, height: 38 });
  }, [isNightMode, selectedThemePalette]);

  useEffect(() => {
    let currentZoom = 1;
    const ZOOM_STEP = 0.1;

    const handleWheel = (event: WheelEvent) => {
      if (!event.ctrlKey) return;
      event.preventDefault();
      currentZoom = currentZoom + (event.deltaY < 0 ? ZOOM_STEP : -ZOOM_STEP);
      currentZoom = Math.min(3.0, Math.max(0.25, Math.round(currentZoom * 10) / 10));
      const postais = (window as Window & typeof globalThis & { postais?: { setZoom?: (f: number) => void } }).postais;
      postais?.setZoom?.(currentZoom);
    };

    const initZoom = async () => {
      const postais = (window as Window & typeof globalThis & { postais?: { getZoom?: () => Promise<number> } }).postais;
      const factor = await postais?.getZoom?.();
      if (factor) currentZoom = factor;
    };

    void initZoom();
    window.addEventListener('wheel', handleWheel, { passive: false });
    return () => window.removeEventListener('wheel', handleWheel);
  }, []);

  useEffect(() => {
    document.documentElement.setAttribute('lang', appLanguage);

    try {
      window.localStorage.setItem(APP_LANGUAGE_PREF_STORAGE_KEY, appLanguage);
    } catch {
      // Ignore persistence failures (private mode / restricted storage).
    }

    const rootNode = document.getElementById('root');
    if (!rootNode) {
      return;
    }

    applyTranslationsToSubtree(rootNode, appLanguage);

    const observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        if (mutation.type === 'childList') {
          mutation.addedNodes.forEach((node) => {
            applyTranslationsToMutation(node, appLanguage);
          });
          continue;
        }

        if (mutation.type === 'characterData' && mutation.target) {
          applyTranslationsToMutation(mutation.target, appLanguage);
          continue;
        }

        if (mutation.type === 'attributes' && mutation.target) {
          applyTranslationsToMutation(mutation.target, appLanguage);
        }
      }
    });

    observer.observe(rootNode, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: ['placeholder', 'title', 'aria-label'],
    });

    return () => {
      observer.disconnect();
    };
  }, [appLanguage]);

  useEffect(() => {
    try {
      window.localStorage.setItem(REQUEST_HISTORY_STORAGE_KEY, JSON.stringify(requestHistory));
    } catch {
      // Ignore persistence failures (private mode / restricted storage).
    }
  }, [requestHistory]);

  useEffect(() => {
    try {
      window.localStorage.setItem(FAVORITE_ENDPOINTS_STORAGE_KEY, JSON.stringify(favoriteEndpoints));
    } catch {
      // Ignore persistence failures (private mode / restricted storage).
    }
  }, [favoriteEndpoints]);

  useEffect(() => {
    try {
      window.localStorage.setItem(FAVORITE_BASE_ENDPOINTS_STORAGE_KEY, JSON.stringify(favoriteBaseEndpoints));
    } catch {
      // Ignore persistence failures (private mode / restricted storage).
    }
  }, [favoriteBaseEndpoints]);

  useEffect(() => {
    try {
      if (window.localStorage.getItem(FAVORITE_ENDPOINT_ENV_MIGRATION_KEY) === 'done') {
        return;
      }

      setFavoriteEndpoints((current) => current.map((entry) => ({ ...entry, environment: 'PROD' })));
      setFavoriteBaseEndpoints((current) => current.map((entry) => ({ ...entry, environment: 'PROD' })));
      setFavoriteRequests((current) => current.map((entry) => ({ ...entry, environment: 'PROD' })));
      setFavoriteEnvironment('PROD');
      window.localStorage.setItem(FAVORITE_ENV_PREF_STORAGE_KEY, 'PROD');
      window.localStorage.setItem(FAVORITE_ENDPOINT_ENV_MIGRATION_KEY, 'done');
    } catch {
      // Ignore persistence failures (private mode / restricted storage).
    }
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem(FAVORITE_COMMANDS_STORAGE_KEY, JSON.stringify(favoriteCommands));
    } catch {
      // Ignore persistence failures (private mode / restricted storage).
    }
  }, [favoriteCommands]);

  useEffect(() => {
    try {
      window.localStorage.setItem(FAVORITE_REQUESTS_STORAGE_KEY, JSON.stringify(favoriteRequests));
    } catch {
      // Ignore persistence failures (private mode / restricted storage).
    }
  }, [favoriteRequests]);

  useEffect(() => {
    try {
      window.localStorage.setItem(METHOD_PREF_STORAGE_KEY, method);
    } catch {
      // Ignore persistence failures (private mode / restricted storage).
    }

    setBaseEndpoint('');
    setCommandEndpoint('');
    setSelectedFavoriteCommandIdsOrdered([]);
    setShowFavoriteCommandsSelector(false);
    setHideBaseEndpointMatchesUntilEdit(false);
    setHideCommandMatchesUntilEdit(false);

    if (method !== 'GET') {
      setFocusedGetEndpointIndex(null);
    } else {
      setFocusedPostEndpointIndex(null);
    }
  }, [method]);

  useEffect(() => {
    try {
      window.localStorage.setItem(FAVORITE_ENV_PREF_STORAGE_KEY, favoriteEnvironment);
    } catch {
      // Ignore persistence failures (private mode / restricted storage).
    }
  }, [favoriteEnvironment]);

  useEffect(() => {
    try {
      window.localStorage.setItem(BASIC_METHOD_FILTER_PREF_STORAGE_KEY, basicMethodFilterEnabled ? 'true' : 'false');
      window.localStorage.setItem(`${BASIC_METHOD_FILTER_PREF_STORAGE_KEY}.methods`, JSON.stringify(disabledBasicMethods));
    } catch {
      // Ignore persistence failures (private mode / restricted storage).
    }
  }, [basicMethodFilterEnabled, disabledBasicMethods]);

  useEffect(() => {
    try {
      window.localStorage.setItem(DEFAULT_SAFETY_CHECKS_ENABLED_PREF_KEY, defaultSafetyChecksEnabled ? 'true' : 'false');
      window.localStorage.setItem(DEFAULT_SAFETY_CHECK_METHODS_PREF_KEY, JSON.stringify(defaultSafetyCheckMethods));
    } catch {
      // Ignore persistence failures (private mode / restricted storage).
    }
  }, [defaultSafetyChecksEnabled, defaultSafetyCheckMethods]);

  useEffect(() => {
    try {
      window.localStorage.setItem(SHOW_COMPOSER_FAVORITES_LIST_PREF_STORAGE_KEY, showFavoriteCommandsListInComposer ? 'true' : 'false');
    } catch {
      // Ignore persistence failures (private mode / restricted storage).
    }
  }, [showFavoriteCommandsListInComposer]);

  useEffect(() => {
    try {
      window.localStorage.setItem(AUTO_COLLAPSE_ENDPOINTS_PREF_STORAGE_KEY, autoCollapseEndpoints ? 'true' : 'false');
      window.localStorage.setItem(AUTO_COLLAPSE_ENDPOINTS_LIMIT_PREF_STORAGE_KEY, String(autoCollapseEndpointsLimit));
    } catch {
      // Ignore persistence failures (private mode / restricted storage).
    }
  }, [autoCollapseEndpoints, autoCollapseEndpointsLimit]);

  useEffect(() => {
    if (showFavoriteCommandsListInComposer) {
      return;
    }

    setShowFavoriteCommandsSelector(false);
  }, [showFavoriteCommandsListInComposer]);

  useEffect(() => {
    setFavoriteBaseEndpointDraft((current) => ({ ...current, environment: favoriteEnvironment }));
  }, [favoriteEnvironment]);

  useEffect(() => {
    if (focusedGetEndpointIndex !== null && focusedGetEndpointIndex >= getEndpointTuples.length) {
      setFocusedGetEndpointIndex(null);
    }
  }, [focusedGetEndpointIndex, getEndpointTuples.length]);

  useEffect(() => {
    if (focusedPostEndpointIndex !== null && focusedPostEndpointIndex >= postEndpointTuples.length) {
      setFocusedPostEndpointIndex(null);
    }
  }, [focusedPostEndpointIndex, postEndpointTuples.length]);

  useEffect(() => {
    setPostEndpointTupleIds((current) => {
      if (current.length === postEndpointTuples.length) {
        return current;
      }

      if (current.length > postEndpointTuples.length) {
        return current.slice(0, postEndpointTuples.length);
      }

      const next = [...current];
      while (next.length < postEndpointTuples.length) {
        next.push(createHistoryId());
      }
      return next;
    });
  }, [postEndpointTuples.length]);

  useEffect(() => {
    setEndpointRawBodiesByTupleId((prev) => {
      let changed = false;
      const next = { ...prev };

      postEndpointTupleIds.forEach((tupleId) => {
        if (!(tupleId in next)) {
          next[tupleId] = '';
          changed = true;
        }
      });

      return changed ? next : prev;
    });

    setEndpointRuntimeParamsByTupleId((prev) => {
      let changed = false;
      const next = { ...prev };

      postEndpointTupleIds.forEach((tupleId) => {
        if (!(tupleId in next)) {
          next[tupleId] = {};
          changed = true;
        }
      });

      return changed ? next : prev;
    });
  }, [postEndpointTupleIds]);

  // Cancel the composer draft whenever the user switches to an existing tuple,
  // so the textarea shows that tuple's real RAW body and not a stale draft.
  useEffect(() => {
    setComposerDraftRawBody(null);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedPostEndpointIndex]);

  useEffect(() => {
    if (method !== 'POST') {
      return;
    }

    const activeEndpoint = postEndpointTuples[selectedPostEndpointIndex] ?? '';
    if (endpoint !== activeEndpoint) {
      setEndpoint(activeEndpoint);
    }
  }, [endpoint, method, postEndpointTuples, selectedPostEndpointIndex]);

  useEffect(() => {
    const availableIds = new Set(contextualFavoriteCommands.map((entry) => entry.id));
    setSelectedFavoriteCommandIdsOrdered((current) => current.filter((id) => availableIds.has(id)));
  }, [contextualFavoriteCommands]);

  function isFavoriteEndpoint(value: string, endpointMethod: HttpMethod) {
    const normalized = normalizeFavoriteEndpoint(value);
    return normalized !== '' && favoriteEndpoints.some((entry) => entry.url === normalized && entry.method === endpointMethod && entry.environment === favoriteEnvironment);
  }

  function isFavoriteBaseEndpoint(value: string) {
    const normalized = normalizeFavoriteBaseEndpoint(value);
    return normalized !== '' && favoriteBaseEndpoints.some((entry) => entry.baseUrl === normalized && entry.environment === favoriteEnvironment);
  }

  function isFavoriteCommand(value: string, endpointMethod: HttpMethod) {
    const normalized = normalizeFavoriteCommand(value);
    if (normalized === '') return false;
    const currentRaw = endpointMethod === 'POST' && bodyMode === 'RAW'
      ? (composerDraftRawBody !== null ? composerDraftRawBody : resolveRawBodyForPostTuple(selectedPostEndpointTupleId))
      : '';
    return favoriteCommands.some((entry) =>
      entry.command === normalized &&
      entry.method === endpointMethod &&
      (entry.defaultRawBody ?? '') === currentRaw
    );
  }

  function toggleFavoriteBaseEndpoint(value: string) {
    const normalized = normalizeFavoriteBaseEndpoint(value);
    if (!normalized) {
      setStatusMessage('Escribe un endpoint base valido antes de anadirlo a favoritos.');
      return;
    }

    setFavoriteBaseEndpoints((current) => {
      const existing = current.find((entry) => entry.baseUrl === normalized && entry.environment === favoriteEnvironment);
      if (existing) {
        setStatusMessage(`Endpoint base eliminado de favoritos: ${normalized}`);
        return current.filter((entry) => !(entry.baseUrl === normalized && entry.environment === favoriteEnvironment));
      }

      setStatusMessage(`Endpoint base guardado en favoritos: ${normalized}`);
      return [{
        id: createHistoryId(),
        name: normalizeFavoriteName(createDefaultFavoriteBaseEndpointName(normalized)),
        description: '',
        baseUrl: normalized,
        environment: favoriteEnvironment,
        createdAt: new Date().toISOString(),
      }, ...current.filter((entry) => !(entry.baseUrl === normalized && entry.environment === favoriteEnvironment))];
    });
  }

    function saveFavoriteBaseEndpointDraft() {
      const normalizedBaseUrl = normalizeFavoriteBaseEndpoint(favoriteBaseEndpointDraft.baseUrl);
      const normalizedName = normalizeFavoriteName(favoriteBaseEndpointDraft.name || createDefaultFavoriteBaseEndpointName(normalizedBaseUrl));
      const normalizedDescription = normalizeRestDescription(favoriteBaseEndpointDraft.description);

      if (!normalizedBaseUrl) {
        setStatusMessage('Escribe una URL base valida antes de guardarla.');
        return;
      }

      let created = false;

      setFavoriteBaseEndpoints((current) => {
        const existing = current.find((entry) => entry.baseUrl === normalizedBaseUrl && entry.environment === favoriteBaseEndpointDraft.environment);
        if (existing) {
          setStatusMessage('Ese endpoint base ya existe en favoritos.');
          return current;
        }

        created = true;

        return [{
          id: createHistoryId(),
          name: normalizedName,
          description: normalizedDescription,
          baseUrl: normalizedBaseUrl,
          environment: favoriteBaseEndpointDraft.environment,
          createdAt: new Date().toISOString(),
        }, ...current];
      });

    if (!created) {
      return;
    }

      setFavoriteBaseEndpointDraft({
        name: '',
        baseUrl: '',
        description: '',
        environment: favoriteEnvironment,
      });
      setShowFavoriteBaseCreateForm(false);
      setStatusMessage('Endpoint base favorito creado.');
    }

  function toggleFavoriteCommand(value: string, endpointMethod: HttpMethod) {
    const normalized = normalizeFavoriteCommand(value);
    if (!normalized) {
      setStatusMessage('Escribe un comando valido antes de anadirlo a favoritos.');
      return;
    }

    const currentRaw = endpointMethod === 'POST' && bodyMode === 'RAW'
      ? (composerDraftRawBody !== null ? composerDraftRawBody : resolveRawBodyForPostTuple(selectedPostEndpointTupleId))
      : '';

    setFavoriteCommands((current) => {
      const exactMatch = current.find((entry) =>
        entry.command === normalized &&
        entry.method === endpointMethod &&
        (entry.defaultRawBody ?? '') === currentRaw
      );

      if (exactMatch) {
        setStatusMessage(`Comando eliminado de favoritos (${endpointMethod}): ${normalized}`);
        return current.filter((entry) => entry.id !== exactMatch.id);
      }

      setStatusMessage(`Comando guardado en favoritos (${endpointMethod}): ${normalized}`);
      return [{
        id: createHistoryId(),
        name: normalizeFavoriteName(createDefaultFavoriteCommandName(normalized)),
        description: '',
        command: normalized,
        defaultRawBody: currentRaw,
        postResponseScript: '',
        method: endpointMethod,
        createdAt: new Date().toISOString(),
      }, ...current];
    });
  }

  function saveFavoriteCommandDraft() {
    const normalizedCommand = normalizeFavoriteCommand(favoriteCommandDraft.command);
    const normalizedName = normalizeFavoriteName(favoriteCommandDraft.name || createDefaultFavoriteCommandName(normalizedCommand));
    const normalizedDescription = normalizeRestDescription(favoriteCommandDraft.description);

    if (!normalizedCommand) {
      setStatusMessage('Escribe un comando valido antes de guardarlo.');
      return;
    }

    let created = false;

    setFavoriteCommands((current) => {
      const existing = current.find((entry) => (
        entry.command === normalizedCommand
        && entry.method === favoriteCommandDraft.method
        && (entry.defaultRawBody ?? '') === favoriteCommandDraft.defaultRawBody
        && normalizeRestDescription(entry.description ?? '') === normalizedDescription
        && (entry.postResponseScript ?? '') === favoriteCommandDraft.postResponseScript
      ));

      if (existing) {
        setStatusMessage('Ese comando favorito ya existe.');
        return current;
      }

      created = true;

      return [{
        id: createHistoryId(),
        name: normalizedName,
        description: normalizedDescription,
        command: normalizedCommand,
        defaultRawBody: favoriteCommandDraft.method === 'POST' ? favoriteCommandDraft.defaultRawBody : '',
        postResponseScript: favoriteCommandDraft.postResponseScript,
        method: favoriteCommandDraft.method,
        createdAt: new Date().toISOString(),
      }, ...current];
    });

    if (!created) {
      return;
    }

    setFavoriteCommandDraft({
      name: '',
      command: '',
      description: '',
      method,
      defaultRawBody: '',
      postResponseScript: '',
    });
    setShowFavoriteCommandCreateForm(false);
    setStatusMessage('Comando favorito creado.');
  }

  function updateBaseEndpoint(value: string) {
    setBaseEndpoint(value);
    setHideBaseEndpointMatchesUntilEdit(false);
    setActiveBaseEndpointMatchIndex(-1);
    setComposerDraftRawBody((current) => current ?? '');
  }

  function updateCommandEndpoint(value: string) {
    setCommandEndpoint(value);
    setHideCommandMatchesUntilEdit(false);
    setActiveCommandMatchIndex(-1);
    setSelectedFavoriteCommandIdsOrdered([]);
    setComposerDraftRawBody((current) => current ?? '');
  }

  function applyFavoriteBaseEndpoint(value: string) {
    setBaseEndpoint(value);
    setHideBaseEndpointMatchesUntilEdit(true);
    setActiveBaseEndpointMatchIndex(-1);
    setComposerDraftRawBody((current) => current ?? '');
    setStatusMessage(`Endpoint base cargado en el constructor: ${value}`);
  }

  function isFavoriteSafetyCheckActive(entry: FavoriteCommandEntry | FavoriteEndpointEntry): boolean {
    return entry.safetyCheckActive ?? (defaultSafetyChecksEnabled && defaultSafetyCheckMethods[entry.method]);
  }

  function confirmFavoriteLoad(
    kind: 'endpoint' | 'comando',
    value: string,
    safetyAdvice: string | undefined,
    isActive: boolean,
    action: () => void,
  ) {
    if (!isActive) {
      action();
      return;
    }

    openConfirmDialog({
      title: 'Confirmar carga en Inicio',
      description: safetyAdvice?.trim() || `¿Seguro quieres cargar el siguiente ${kind}?`,
      detailLines: [value],
      confirmLabel: 'Aceptar y cargar',
    }, action);
  }

  function applyFavoriteCommand(entry: FavoriteCommandEntry) {
    confirmFavoriteLoad('comando', entry.command, entry.safetyAdvice, isFavoriteSafetyCheckActive(entry), () => {
      setCommandEndpoint(entry.command);
      if (entry.method === 'POST') {
        const raw = entry.defaultRawBody ?? '';
        setBodyMode('RAW');
        setRawBodyText(raw);
        setComposerDraftRawBody(raw);
      }
      setHideCommandMatchesUntilEdit(true);
      setActiveCommandMatchIndex(-1);
      setStatusMessage(`Comando cargado en el constructor: ${entry.command}`);
    });
  }

  function handleBaseEndpointKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (!isBaseEndpointFocused || hideBaseEndpointMatchesUntilEdit || baseEndpointMatches.length === 0) {
      return;
    }

    if (event.key === 'Tab') {
      event.preventDefault();
      setActiveBaseEndpointMatchIndex((current) => {
        const count = baseEndpointMatches.length;
        const next = event.shiftKey ? current - 1 : current + 1;
        return ((next % count) + count) % count;
      });
      return;
    }

    if (event.key === 'Enter' && activeBaseEndpointMatchIndex >= 0) {
      event.preventDefault();
      const selected = baseEndpointMatches[activeBaseEndpointMatchIndex];
      if (selected) {
        applyFavoriteBaseEndpoint(selected.baseUrl);
      }
    }
  }

  function handleCommandEndpointKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (!isCommandEndpointFocused || hideCommandMatchesUntilEdit || commandMatches.length === 0) {
      return;
    }

    if (event.key === 'Tab') {
      event.preventDefault();
      setActiveCommandMatchIndex((current) => {
        const count = commandMatches.length;
        const next = event.shiftKey ? current - 1 : current + 1;
        return ((next % count) + count) % count;
      });
      return;
    }

    if (event.key === 'Enter' && activeCommandMatchIndex >= 0) {
      event.preventDefault();
      const selected = commandMatches[activeCommandMatchIndex];
      if (selected) {
        applyFavoriteCommand(selected);
      }
    }
  }

  function resolveRawBodyForPostTuple(tupleId?: string): string {
    if (method === 'POST' && tupleId !== undefined) {
      // Strict tuple resolution: missing mapping means empty raw for that tuple.
      return endpointRawBodiesByTupleId[tupleId] ?? '';
    }
    return rawBodyText;
  }

  function resolveRawBodyForEndpoint(_endpointUrl?: string): string {
    return rawBodyText;
  }

  function toggleSelectedFavoriteCommand(commandId: string) {
    setSelectedFavoriteCommandIdsOrdered((current) => {
      if (current.includes(commandId)) {
        return current.filter((id) => id !== commandId);
      }

      return [...current, commandId];
    });
  }

  function applyComposedEndpointsToCurrentMethod(mode: 'add' | 'replace') {
    if (!canApplyComposedEndpoints) {
      setStatusMessage('Completa endpoint base y comando para construir la URL.');
      return;
    }

    if (mode === 'replace') {
      pendingScrollRef.current = { kind: 'replaced' };
    } else {
      keepComposerInPlace();
    }

    const existingEndpointsForMode = method === 'GET' ? getEndpointTuples : postEndpointTuples;
    const endpointsToApply = (autoRenameDuplicateParams && mode === 'add')
      ? composedEndpointsFromSelection.map((endpoint, endpointIndex, allEndpoints) => {
        const priorGenerated = allEndpoints.slice(0, endpointIndex);
        return renameDuplicateEndpointParams(endpoint, [...existingEndpointsForMode, ...priorGenerated]);
      })
      : composedEndpointsFromSelection;
    const firstComposedEndpoint = endpointsToApply[0] ?? '';
    const firstSelectedCommand = selectedFavoriteCommandsOrdered[0];
    const defaultRawFromCommand = firstSelectedCommand?.method === 'POST' && method === 'POST' ? (firstSelectedCommand.defaultRawBody ?? '') : '';
    const discardedImportedRows = mode === 'replace' && method === 'POST' && rows.length > 0;

    if (discardedImportedRows) {
      setRows([]);
      setSelectedRowIndex(0);
      setFileName('');
      setImportErrors([]);
      setResults([]);
      setDispatchErrors([]);
      setShowImportPanel(false);
      setShowPreviewPanel(false);
    }

    if (method === 'GET') {
      const hasOnlyBlankGetTuple = getEndpointTuples.length === 1 && getEndpointTuples[0].trim() === '';
      const baseIndex = mode === 'replace' || hasOnlyBlankGetTuple ? 0 : getEndpointTuples.length;
      const retainedIds = mode === 'replace' || hasOnlyBlankGetTuple ? [] : getEndpointTupleIds.slice(0, baseIndex);
      while (retainedIds.length < baseIndex) {
        retainedIds.push(createHistoryId());
      }
      const newIds = [...retainedIds, ...endpointsToApply.map(() => createHistoryId())];

      setGetEndpointTuples((current) => {
        const hasOnlyBlankTuple = current.length === 1 && current[0].trim() === '';
        if (mode === 'replace') {
          return endpointsToApply;
        }

        return hasOnlyBlankTuple ? endpointsToApply : [...current, ...endpointsToApply];
      });

      setGetEndpointTupleIds(newIds);
      setEndpointRuntimeParamsByTupleId((prev) => {
        const next = mode === 'replace' ? {} : { ...prev };
        endpointsToApply.forEach((composedEndpoint, endpointIndex) => {
          const tupleId = newIds[baseIndex + endpointIndex];
          next[tupleId] = Object.fromEntries(
            extractEndpointRuntimeParams(composedEndpoint).map(({ name }) => [name, '']),
          );
        });

        return syncMatchingParamValuesAcrossTuples(
          next,
          mode === 'replace' ? {} : pathParamValues,
        ).runtimeParamsByTupleId;
      });

      const selectedIndexForGet = baseIndex;

      setSelectedGetEndpointIndex(selectedIndexForGet);
      setHideGetEndpointMatchesByIndex((current) => {
        const next = mode === 'replace' ? {} : { ...current };
        next[baseIndex] = true;
        for (let offset = 1; offset < endpointsToApply.length; offset += 1) {
          next[baseIndex + offset] = true;
        }

        return next;
      });

      if (mode === 'replace') {
        setStatusMessage(`${endpointsToApply.length} endpoint(s) aplicados sustituyendo todas las tuplas GET.`);
      } else if (endpointsToApply.length === 1) {
        setStatusMessage(`Endpoint compuesto anadido como nueva tupla GET: ${firstComposedEndpoint}`);
      } else {
        setStatusMessage(`${endpointsToApply.length} endpoints anadidos como nuevas tuplas GET.`);
      }
    } else {
      // Use the composer draft as the RAW source so existing tuples are never overwritten
      const currentRawBody = composerDraftRawBody ?? (selectedPostEndpointTupleId ? resolveRawBodyForPostTuple(selectedPostEndpointTupleId) : rawBodyText);
      const hasOnlyBlankTuple = postEndpointTuples.length === 1 && postEndpointTuples[0].trim() === '';
      const baseIndex = mode === 'replace'
        ? 0
        : (hasOnlyBlankTuple ? 0 : postEndpointTuples.length);

      const newCount = mode === 'replace' ? endpointsToApply.length : (hasOnlyBlankTuple ? endpointsToApply.length : postEndpointTupleIds.length + endpointsToApply.length);
      // When adding to a blank-only tuple list, generate fresh IDs (don't reuse the blank tuple's ID)
      const newIds = (mode === 'replace' || hasOnlyBlankTuple) ? [] : [...postEndpointTupleIds];
      while (newIds.length < newCount) {
        newIds.push(createHistoryId());
      }

      setPostEndpointTuples((current) => {
        if (mode === 'replace') {
          return endpointsToApply;
        }
        return hasOnlyBlankTuple ? endpointsToApply : [...current, ...endpointsToApply];
      });
      
      setPostEndpointTupleIds(newIds);
      
      setSelectedPostEndpointIndex(baseIndex);
      setFocusedPostEndpointIndex(baseIndex);
      setEndpoint(firstComposedEndpoint);
      
      setEndpointRawBodiesByTupleId((prev) => {
        const next = mode === 'replace' ? {} : { ...prev };
        for (let idx = 0; idx < endpointsToApply.length; idx += 1) {
          const tupleIndex = baseIndex + idx;
          const tupleId = newIds[tupleIndex];
          if (tupleId) {
            const selectedCommand = selectedFavoriteCommandsOrdered[idx];
            const commandRaw = selectedCommand?.method === 'POST' ? (selectedCommand.defaultRawBody ?? '') : '';
            const resolvedRaw = commandRaw || currentRawBody || defaultRawFromCommand;
            next[tupleId] = resolvedRaw;
          }
        }
        return next;
      });

      setEndpointRuntimeParamsByTupleId((prev) => {
        const next = mode === 'replace' ? {} : { ...prev };
        for (let idx = 0; idx < endpointsToApply.length; idx += 1) {
          const tupleIndex = baseIndex + idx;
          const tupleId = newIds[tupleIndex];
          if (tupleId) {
            next[tupleId] = Object.fromEntries(
              extractEndpointRuntimeParams(endpointsToApply[idx]).map(({ name }) => [name, '']),
            );
          }
        }
        return syncMatchingParamValuesAcrossTuples(
          next,
          mode === 'replace' ? {} : pathParamValues,
        ).runtimeParamsByTupleId;
      });
      
      setHidePostEndpointMatchesByIndex((current) => {
        const next = mode === 'replace' ? {} : { ...current };
        next[baseIndex] = true;
        for (let offset = 1; offset < endpointsToApply.length; offset += 1) {
          next[baseIndex + offset] = true;
        }

        return next;
      });
      if (mode === 'replace') {
        setStatusMessage(`${endpointsToApply.length} endpoint(s) POST aplicados sustituyendo todas las tuplas.${discardedImportedRows ? ' Se descartaron las filas del archivo importado.' : ''}`);
      } else if (endpointsToApply.length === 1) {
        setStatusMessage(`Endpoint compuesto anadido como nueva tupla POST: ${firstComposedEndpoint}`);
      } else {
        setStatusMessage(`${endpointsToApply.length} endpoints anadidos como nuevas tuplas POST.`);
      }
    }

    // Exit draft mode: the new tuples now own their RAW independently
    setComposerDraftRawBody(null);

    setShowFavoriteCommandsSelector(false);

    setActiveSection('composer');
  }

  function doesResultMatchFavoriteCommand(result: DispatchResult, commandEntry: FavoriteCommandEntry): boolean {
    const normalizedCommand = normalizeFavoriteCommand(commandEntry.command);
    if (!normalizedCommand) {
      return false;
    }

    const commandHasQuery = normalizedCommand.includes('?');

    // Build a regex that treats {{placeholder}} tokens as wildcards matching any URL segment value
    const commandSegments = normalizedCommand.split(/\{\{[^}]+\}\}/);
    const commandRegex = new RegExp(
      commandSegments.map((seg) => seg.replace(/[.+^${}()|[\]\\]/g, '\\$&')).join('[^/?#&]+')
    );

    const candidates = [result.finalUrl, result.requestPreview.url]
      .map((value) => value.trim())
      .filter((value) => value !== '');

    return candidates.some((urlValue) => {
      try {
        const parsedUrl = new URL(urlValue);
        const pathname = parsedUrl.pathname.replace(/\/+$/, '');
        const pathnameWithQuery = (parsedUrl.pathname + parsedUrl.search).replace(/\/+$/, '');
        const target = commandHasQuery ? pathnameWithQuery : pathname;
        return target.endsWith(normalizedCommand) || target.includes(normalizedCommand) || commandRegex.test(target);
      } catch {
        const normalizedUrl = urlValue.replace(/\/+$/, '');
        return normalizedUrl.endsWith(normalizedCommand) || normalizedUrl.includes(normalizedCommand) || commandRegex.test(normalizedUrl);
      }
    });
  }

  function resolveFavoriteCommandForResult(result: DispatchResult): FavoriteCommandEntry | null {
    const matches = getFavoriteCommands.filter((entry) => doesResultMatchFavoriteCommand(result, entry));
    if (matches.length === 0) {
      return null;
    }

    return matches.sort((left, right) => right.command.length - left.command.length)[0] ?? null;
  }

  function findLatestGetResultForCommand(commandEntry: FavoriteCommandEntry): DispatchResult | null {
    for (let index = results.length - 1; index >= 0; index -= 1) {
      const candidate = results[index];
      if (candidate.method !== 'GET') {
        continue;
      }

      if (doesResultMatchFavoriteCommand(candidate, commandEntry)) {
        return candidate;
      }
    }

    return null;
  }

  function generateSampleScriptForCommand(commandEntry: FavoriteCommandEntry, responseContext: PostResponseScriptContext) {
    const suggestedPaths = createPostResponseSuggestedPaths(responseContext);
    const isPlainTextBody = typeof responseContext.body === 'string' && responseContext.body.trim().length > 0;
    if (suggestedPaths.length === 0 && !isPlainTextBody) {
      setStatusMessage('No se encontraron campos estructurados para generar un sample de script.');
      return;
    }

    const pathTreeNodes = buildPathTree(suggestedPaths, responseContext);
    const defaultSelection = suggestedPaths.slice(0, 8);
    setSampleScriptDialog({
      mode: 'create',
      commandId: commandEntry.id,
      commandLabel: commandEntry.command,
      suggestedPaths,
      selectedPaths: defaultSelection,
      preservedColumnNames: {},
      context: responseContext,
      searchFilter: '',
      pathTreeNodes,
      expandedNodes: new Set(),
    });
  }

  function editActiveScriptForCommand(commandEntry: FavoriteCommandEntry, responseContext: PostResponseScriptContext) {
    const script = commandEntry.postResponseScript?.trim();
    if (!script) {
      setStatusMessage(`El comando ${commandEntry.command} no tiene script activo. Genera uno primero.`);
      return;
    }

    const suggestedPaths = createPostResponseSuggestedPaths(responseContext);
    const preservedColumnNames = extractScriptColumnNames(script);
    const selectedPathsFromScript = extractSelectedPathsFromScript(script, suggestedPaths);
    const columnOrderFromScript = extractColumnOrderFromScript(script);
    const mergedSuggestedPaths = Array.from(new Set([...selectedPathsFromScript, ...suggestedPaths]));
    const pathTreeNodes = buildPathTree(mergedSuggestedPaths, responseContext);

    if (columnOrderFromScript.length > 0) {
      setPostResponseColumnOrders((current) => ({
        ...current,
        [commandEntry.id]: columnOrderFromScript,
      }));
    }

    // Expand paths with their ancestors so the tree shows correct selection state
    const selectedPathsWithAncestors = expandPathsWithAncestors(selectedPathsFromScript);

    setSampleScriptDialog({
      mode: 'edit',
      commandId: commandEntry.id,
      commandLabel: commandEntry.command,
      suggestedPaths: mergedSuggestedPaths,
      selectedPaths: selectedPathsWithAncestors,
      preservedColumnNames,
      context: responseContext,
      searchFilter: '',
      pathTreeNodes,
      expandedNodes: new Set(),
    });
  }

  function getPathDescendants(path: string, allPaths: string[]): string[] {
    // Get this path plus all paths that are children/descendants
    const results = [path]; // Include the path itself
    
    // Match exact children and deeper descendants
    const pathWithDot = path.endsWith('.') ? path : `${path}.`;
    const pathWithBracket = path.endsWith('.') ? path.slice(0, -1) + '.[' : `${path}.[`;
    
    allPaths.forEach((p) => {
      if (p !== path && (p.startsWith(pathWithDot) || p.startsWith(pathWithBracket))) {
        if (!results.includes(p)) {
          results.push(p);
        }
      }
    });
    
    return results;
  }

  function getLeafPaths(selectedPaths: string[], suggestedPaths: string[]): string[] {
    // Remove ancestor paths if any of their descendants are also selected
    // This ensures we only pass "leaf" paths to the script generation
    return selectedPaths.filter((path) => {
      const descendants = getPathDescendants(path, suggestedPaths);
      // If this path has any descendants that are also selected, skip this path
      // (keep only the leaf descendants)
      const hasSelectedDescendant = descendants.some(
        (desc) => desc !== path && selectedPaths.includes(desc)
      );
      return !hasSelectedDescendant;
    });
  }

  function expandPathsWithAncestors(paths: string[]): string[] {
    // Given a list of paths, return the paths plus all their ancestors
    const allPaths = new Set(paths);
    
    paths.forEach((path) => {
      const ancestors = getPathAncestors(path);
      ancestors.forEach((ancestor) => allPaths.add(ancestor));
    });
    
    return Array.from(allPaths);
  }

  function getPathAncestors(path: string): string[] {
    // Get all parent paths, correctly handling bracket notation like [*]
    const ancestors: string[] = [];
    
    // Split on dots, but keep bracket notation attached to what comes before
    // e.g., "body.[*].containerDimensionsType" → ["body", "[*]", "containerDimensionsType"]
    const parts = path.split('.').filter(Boolean);
    
    let current = '';
    for (let i = 0; i < parts.length - 1; i++) { // -1 because we don't want the full path itself
      const part = parts[i];
      
      // Always append with dot, including bracket notation
      if (current === '') {
        current = part;
      } else {
        current += '.' + part;
      }
      
      if (!ancestors.includes(current)) {
        ancestors.push(current);
      }
    }
    
    return ancestors;
  }

  function toggleSampleScriptPath(path: string) {
    setSampleScriptDialog((current) => {
      if (!current) {
        return current;
      }

      const isSelected = current.selectedPaths.includes(path);
      
      let newSelectedPaths = [...current.selectedPaths];

      if (isSelected) {
        // Deselecting: remove this path and all its descendants
        const descendants = getPathDescendants(path, current.suggestedPaths);
        newSelectedPaths = newSelectedPaths.filter((p) => !descendants.includes(p));
        
        // Also deselect ancestors if they have no other selected children
        const ancestors = getPathAncestors(path);
        ancestors.forEach((ancestor) => {
          const ancestorDescendants = getPathDescendants(ancestor, current.suggestedPaths);
          const hasSelectedDescendants = ancestorDescendants.some(
            (d) => d !== ancestor && newSelectedPaths.includes(d)
          );
          if (!hasSelectedDescendants) {
            newSelectedPaths = newSelectedPaths.filter((p) => p !== ancestor);
          }
        });
      } else {
        // Selecting: add this path and all its descendants
        const descendants = getPathDescendants(path, current.suggestedPaths);
        descendants.forEach((d) => {
          if (!newSelectedPaths.includes(d)) {
            newSelectedPaths.push(d);
          }
        });
        
        // Also select all ancestors
        const ancestors = getPathAncestors(path);
        ancestors.forEach((ancestor) => {
          if (!newSelectedPaths.includes(ancestor)) {
            newSelectedPaths.push(ancestor);
          }
        });
      }
      return {
        ...current,
        selectedPaths: newSelectedPaths,
      };
    });
  }

  function toggleAllSampleScriptPaths() {
    setSampleScriptDialog((current) => {
      if (!current) {
        return current;
      }

      const allSelected = current.suggestedPaths.length > 0
        && current.selectedPaths.length === current.suggestedPaths.length;

      return {
        ...current,
        selectedPaths: allSelected ? [] : [...current.suggestedPaths],
      };
    });
  }

  function selectSampleScriptPathsByPrefix(prefix: 'meta.' | 'headers.' | 'body.') {
    setSampleScriptDialog((current) => {
      if (!current) {
        return current;
      }

      // Include paths that start with prefix OR are exactly the prefix root (without dot)
      const prefixRoot = prefix.slice(0, -1); // Remove trailing dot: 'body.' -> 'body'
      const filtered = current.suggestedPaths.filter(
        (path) => path === prefixRoot || path.startsWith(prefix)
      );
      
      return {
        ...current,
        selectedPaths: filtered,
      };
    });
  }

  function closeSampleScriptDialog() {
    setSampleScriptDialog(null);
  }

  function togglePathTreeNodeExpansion(nodePath: string) {
    setSampleScriptDialog((current) => {
      if (!current) return null;
      const expanded = current.expandedNodes || new Set();
      const newExpanded = new Set(expanded);
      if (newExpanded.has(nodePath)) {
        newExpanded.delete(nodePath);
      } else {
        newExpanded.add(nodePath);
      }
      return {
        ...current,
        expandedNodes: newExpanded,
      };
    });
  }

  function renderPathTreeNodes(
    nodes: PathTreeNode[],
    selectedPaths: string[],
    expandedNodes: Set<string>,
    onTogglePath: (path: string) => void,
    onToggleExpand: (nodePath: string) => void
  ): React.ReactNode {
    if (nodes.length === 0) {
      return <div className="muted-small" style={{ padding: '1rem', textAlign: 'center' }}>No se encontraron campos.</div>;
    }

    return nodes.map((node) => renderPathTreeNode(node, selectedPaths, expandedNodes, onTogglePath, onToggleExpand, ''));
  }

  function renderPathTreeNode(
    node: PathTreeNode,
    selectedPaths: string[],
    expandedNodes: Set<string>,
    onTogglePath: (path: string) => void,
    onToggleExpand: (nodePath: string) => void,
    indent: string
  ): React.ReactNode {
    const key = `path-tree-${node.fullPath}`;
    const isExpanded = expandedNodes.has(node.fullPath);
    const checked = selectedPaths.includes(node.fullPath);
    const hasChildren = node.children && node.children.length > 0;
    
    // Format value display - improved
    let displayValue = '';
    let valueTooltip = '';
    
    if (node.value !== undefined && node.value !== null) {
      if (typeof node.value === 'object') {
        if (Array.isArray(node.value)) {
          displayValue = `Array[${node.value.length}]`;
          valueTooltip = `Array con ${node.value.length} elementos`;
        } else {
          const keys = Object.keys(node.value);
          displayValue = `Object{${keys.length}}`;
          valueTooltip = `Objeto con ${keys.length} propiedades`;
        }
      } else if (typeof node.value === 'string') {
        displayValue = node.value.length > 50 ? `"${node.value.substring(0, 47)}..."` : `"${node.value}"`;
        valueTooltip = `Texto: ${node.value}`;
      } else if (typeof node.value === 'number') {
        displayValue = `${node.value}`;
        valueTooltip = `Número: ${node.value}`;
      } else if (typeof node.value === 'boolean') {
        displayValue = `${node.value}`;
        valueTooltip = `Booleano: ${node.value}`;
      } else {
        displayValue = String(node.value);
        valueTooltip = `${node.value}`;
      }
    } else if (node.value === null) {
      displayValue = 'null';
      valueTooltip = 'Valor nulo';
    }

    return (
      <div key={key} className="path-tree-node">
        <div className="path-tree-node-header" style={{ marginLeft: indent }}>
          {hasChildren ? (
            <button
              type="button"
              className="path-tree-toggle"
              onClick={() => onToggleExpand(node.fullPath)}
              title={isExpanded ? 'Contraer' : 'Expandir'}
              aria-expanded={isExpanded}
            >
              {isExpanded ? '▼' : '▶'}
            </button>
          ) : (
            <span className="path-tree-toggle-placeholder" />
          )}
          
          <label className={`path-tree-item${checked ? ' path-tree-item-selected' : ''}`}>
            <input
              type="checkbox"
              checked={checked}
              onChange={() => onTogglePath(node.fullPath)}
              aria-label={`Seleccionar ${node.label}`}
            />
            <span className="path-tree-label">{node.label}</span>
            {displayValue && (
              <span className="path-tree-value" title={valueTooltip}>
                {displayValue}
              </span>
            )}
          </label>
        </div>
        
        {hasChildren && isExpanded && (
          <div className="path-tree-children">
            {node.children!.map((child) => renderPathTreeNode(child, selectedPaths, expandedNodes, onTogglePath, onToggleExpand, indent + '  '))}
          </div>
        )}
      </div>
    );
  }

  function saveSampleScriptDialog() {
    if (!sampleScriptDialog) {
      return;
    }

    if (sampleScriptDialog.selectedPaths.length === 0) {
      setStatusMessage('Selecciona al menos un campo para generar el script.');
      return;
    }

    // Get only the leaf paths (remove ancestors if their descendants are selected)
    const leafPaths = getLeafPaths(sampleScriptDialog.selectedPaths, sampleScriptDialog.suggestedPaths);
    
    const nextColumnNames = Object.fromEntries(
      leafPaths
        .map((path) => {
          const key = getColumnKeyForSelectedPath(path);
          const preservedName = sampleScriptDialog.preservedColumnNames[key] ?? sampleScriptDialog.preservedColumnNames[path];
          if (!preservedName) {
            return null;
          }

          return [key, preservedName] as const;
        })
        .filter((entry): entry is readonly [string, string] => entry !== null),
    );

    const sampleScript = createPostResponseSampleScript(leafPaths, nextColumnNames, sampleScriptDialog.context);
    setFavoriteCommands((current) => current.map((entry) => (
      entry.id === sampleScriptDialog.commandId
        ? { ...entry, postResponseScript: sampleScript }
        : entry
    )));
    setStatusMessage(sampleScriptDialog.mode === 'edit'
      ? `Script post-respuesta actualizado para ${sampleScriptDialog.commandLabel}.`
      : `Sample de script post-respuesta generado para ${sampleScriptDialog.commandLabel}.`);
    closeSampleScriptDialog();
  }

  function toggleGetResponseExpanded(key: string) {
    setExpandedGetResponsesByKey((current) => ({ ...current, [key]: !current[key] }));
  }

  function handleResultDetailsToggle(event: React.SyntheticEvent<HTMLDetailsElement>) {
    const details = event.currentTarget;
    const key = details.dataset.resultDetailsKey;
    if (!key) {
      return;
    }

    setExpandedResultDetailsByKey((current) => ({ ...current, [key]: details.open }));
  }

  function openResultDetailsContextMenu(event: React.MouseEvent<HTMLElement>) {
    event.preventDefault();
    const detailsElement = event.currentTarget instanceof HTMLDetailsElement
      ? event.currentTarget
      : event.currentTarget.closest('details');
    if (!(detailsElement instanceof HTMLDetailsElement)) {
      return;
    }

    setResultDetailsContextMenu({
      x: event.clientX,
      y: event.clientY,
      detailsElement,
      isExpanded: detailsElement.open,
    });
  }

  function closeResultDetailsContextMenu() {
    setResultDetailsContextMenu(null);
  }

  function toggleResultDetailsFromContextMenu() {
    if (!resultDetailsContextMenu) {
      return;
    }

    resultDetailsContextMenu.detailsElement.open = !resultDetailsContextMenu.detailsElement.open;
    closeResultDetailsContextMenu();
  }

  function collapseResultDetailsFromContextMenu() {
    if (!resultDetailsContextMenu) {
      return;
    }

    resultDetailsContextMenu.detailsElement.open = false;
    closeResultDetailsContextMenu();
  }

  function collapseResultDetails(event: React.MouseEvent<HTMLButtonElement>) {
    const detailsElement = event.currentTarget.closest('details');
    if (!(detailsElement instanceof HTMLDetailsElement)) {
      return;
    }

    detailsElement.open = false;
  }

  useEffect(() => {
    if (!resultDetailsContextMenu) {
      return;
    }

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        closeResultDetailsContextMenu();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [resultDetailsContextMenu]);

  useEffect(() => {
    const selectTextBlockOnKeyDown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'a') {
        return;
      }

      const activeElement = document.activeElement;
      if (activeElement && activeElement !== document.body && activeElement !== document.documentElement) {
        return;
      }

      const selection = window.getSelection();
      const anchorNode = selection?.anchorNode;
      const textBlock = anchorNode instanceof Element
        ? anchorNode.closest('pre')
        : anchorNode?.parentElement?.closest('pre');

      if (!selection || !textBlock) {
        return;
      }

      event.preventDefault();
      const range = document.createRange();
      range.selectNodeContents(textBlock);
      selection.removeAllRanges();
      selection.addRange(range);
    };

    window.addEventListener('keydown', selectTextBlockOnKeyDown);
    return () => window.removeEventListener('keydown', selectTextBlockOnKeyDown);
  }, []);

  async function copyAllResultsToClipboard() {
    if (results.length === 0) {
      setStatusMessage('No hay respuestas para copiar.');
      return;
    }

    const payload = results
      .map((result, index) => buildResultClipboardText(result, `#${index + 1}`))
      .join('\n\n');

    const copied = await copyTextToClipboard(payload);
    if (copied) {
      setStatusMessage(`Se copiaron ${results.length} respuesta(s) al portapapeles.`);
    } else {
      setStatusMessage('No se pudo copiar al portapapeles.');
    }
  }

  async function copyTextToClipboard(value: string): Promise<boolean> {
    if (!navigator.clipboard || typeof navigator.clipboard.writeText !== 'function') {
      return false;
    }

    try {
      await navigator.clipboard.writeText(value);
      return true;
    } catch {
      return false;
    }
  }

  function markBasicAuthFieldsAsInvalidForUnauthorized() {
    setActiveSection('composer');
    setInterfaceMode('advanced');
    setAuthorizationScheme('BASIC');
    setShowBasicAuthFieldErrors(true);
  }

  function isUnauthorizedResult(result: { status: number; statusText?: string; errorDetail?: string | null }): boolean {
    if (result.status === 401) {
      return true;
    }

    const statusText = (result.statusText ?? '').toLowerCase();
    const errorDetail = (result.errorDetail ?? '').toLowerCase();
    return statusText.includes('unauthorized') || errorDetail.includes('unauthorized');
  }

  function getHttpStatusUserHint(status: number, statusText?: string): string {
    const isEnglish = appLanguage === 'en';
    const statusLabel = statusText?.trim() ? `${status} ${statusText}` : `${status}`;

    switch (status) {
      case 200:
        return isEnglish
          ? `${statusLabel}: OK. The request was processed successfully.`
          : `${statusLabel}: OK. La solicitud se procesó correctamente.`;
      case 201:
        return isEnglish
          ? `${statusLabel}: Resource created successfully.`
          : `${statusLabel}: Recurso creado correctamente.`;
      case 202:
        return isEnglish
          ? `${statusLabel}: Request accepted for processing.`
          : `${statusLabel}: Solicitud aceptada para procesado.`;
      case 204:
        return isEnglish
          ? `${statusLabel}: Success, no content in response.`
          : `${statusLabel}: Correcto, sin contenido en la respuesta.`;
      case 301:
      case 302:
      case 307:
      case 308:
        return isEnglish
          ? `${statusLabel}: Redirect. Resource is available at another URL.`
          : `${statusLabel}: Redirección. El recurso se encuentra en otra URL.`;
      case 400:
        return isEnglish
          ? `${statusLabel}: Bad Request. Request has invalid or incomplete data.`
          : `${statusLabel}: Bad Request. La petición tiene datos inválidos o incompletos.`;
      case 401:
        return isEnglish
          ? `${statusLabel}: Unauthorized. Missing authentication or invalid credentials.`
          : `${statusLabel}: Unauthorized. Falta autenticación o las credenciales no son válidas.`;
      case 403:
        return isEnglish
          ? `${statusLabel}: Forbidden. Server understood the request but access is not authorized.`
          : `${statusLabel}: Forbidden. El servidor entiende la petición pero el acceso no está autorizado.`;
      case 404:
        return isEnglish
          ? `${statusLabel}: Not Found. Requested resource or endpoint does not exist.`
          : `${statusLabel}: Not Found. El recurso o endpoint solicitado no existe.`;
      case 408:
        return isEnglish
          ? `${statusLabel}: Timeout. Server took too long to respond.`
          : `${statusLabel}: Timeout. El servidor tardó demasiado en responder.`;
      case 409:
        return isEnglish
          ? `${statusLabel}: Conflict. Operation conflicts with current resource state.`
          : `${statusLabel}: Conflict. La operación entra en conflicto con el estado actual del recurso.`;
      case 422:
        return isEnglish
          ? `${statusLabel}: Unprocessable Entity. Format is valid, but data does not pass validation.`
          : `${statusLabel}: Unprocessable Entity. El formato es válido, pero los datos no pasan la validación.`;
      case 429:
        return isEnglish
          ? `${statusLabel}: Too Many Requests. Request rate limit exceeded.`
          : `${statusLabel}: Too Many Requests. Se superó el límite de solicitudes permitido.`;
      case 500:
        return isEnglish
          ? `${statusLabel}: Internal Server Error. Server encountered an unexpected error.`
          : `${statusLabel}: Internal Server Error. El servidor encontró un error inesperado.`;
      case 502:
        return isEnglish
          ? `${statusLabel}: Bad Gateway. Communication error between intermediate servers.`
          : `${statusLabel}: Bad Gateway. Error de comunicación entre servidores intermedios.`;
      case 503:
        return isEnglish
          ? `${statusLabel}: Service Unavailable. Service is temporarily unavailable.`
          : `${statusLabel}: Service Unavailable. El servicio no está disponible temporalmente.`;
      case 504:
        return isEnglish
          ? `${statusLabel}: Gateway Timeout. Intermediate server did not receive a response in time.`
          : `${statusLabel}: Gateway Timeout. Un servidor intermedio no recibió respuesta a tiempo.`;
      default:
        break;
    }

    if (status >= 200 && status < 300) {
      return isEnglish ? `${statusLabel}: Successful response.` : `${statusLabel}: Respuesta correcta.`;
    }

    if (status >= 300 && status < 400) {
      return isEnglish
        ? `${statusLabel}: Redirect. You may need to follow another URL.`
        : `${statusLabel}: Redirección. Es posible que se deba seguir otra URL.`;
    }

    if (status >= 400 && status < 500) {
      return isEnglish
        ? `${statusLabel}: Client error. Check URL, credentials, and sent data.`
        : `${statusLabel}: Error de cliente. Revisa URL, credenciales y datos enviados.`;
    }

    if (status >= 500) {
      return isEnglish
        ? `${statusLabel}: Server error. Try again later or review service logs.`
        : `${statusLabel}: Error de servidor. Intenta más tarde o revisa logs del servicio.`;
    }

    return isEnglish
      ? `${statusLabel}: Could not classify HTTP status.`
      : `${statusLabel}: No se pudo clasificar el estado HTTP.`;
  }

  function getResultTone(result: Pick<DispatchResult, 'status' | 'ok'>): 'ok' | 'warn' | 'error' {
    if (result.status >= 200 && result.status < 300) {
      return 'ok';
    }

    if (result.status >= 300 && result.status < 400) {
      return 'warn';
    }

    if (result.ok) {
      return 'ok';
    }

    return 'error';
  }

  function renderEndpointMatches(
    matches: FavoriteEndpointEntry[],
    queryValue: string,
    targetMethod: HttpMethod,
    shouldShow: boolean,
    applyIndex?: number,
  ) {
    if (!shouldShow) {
      return null;
    }

    if (matches.length === 0) {
      if (targetMethod === 'POST' && queryValue.trim().length >= 3 && contextualFavoriteEndpoints.length > 0) {
        return <p className="muted-small">No hay coincidencias con el texto actual.</p>;
      }

      return null;
    }

    return (
      <div className="endpoint-favorites-panel">
        <div className="endpoint-favorites-block">
          <span className="muted-small">Coincidencias</span>
          <div className={`endpoint-favorites-scroll${matches.length >= 3 ? ' endpoint-favorites-scroll-min' : ''}`}>
            {matches.map((favorite) => (
              <div key={`${targetMethod.toLowerCase()}-favorite-${favorite.id}`} className="favorite-match-card">
                <div className="favorite-match-header">
                  <button
                    type="button"
                    className="favorite-description-button"
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => openFavoriteDescriptionDialog(favorite)}
                    title={favorite.description || 'Anadir descripcion REST'}
                  >
                    {favorite.description || 'Anadir descripcion REST'}
                  </button>
                  <span className={`env-badge env-badge-${favorite.environment.toLowerCase()}`}>{favorite.environment}</span>
                </div>
                <button
                  type="button"
                  className="favorite-match-button favorite-summary-surface"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => applyFavoriteEndpoint(favorite.url, targetMethod, applyIndex, favorite.defaultRawBody, favorite.safetyAdvice, isFavoriteSafetyCheckActive(favorite))}
                  title={favorite.url}
                >
                  <span className="favorite-match-url">{favorite.url}</span>
                </button>
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  function renderBaseEndpointMatches() {
    if (!isBaseEndpointFocused || hideBaseEndpointMatchesUntilEdit) {
      return null;
    }

    if (baseEndpointMatches.length === 0) {
      if (normalizedBaseEndpoint.length > 0 && contextualFavoriteBaseEndpoints.length > 0) {
        return <p className="muted-small">No hay coincidencias de endpoint base.</p>;
      }

      return null;
    }

    return (
      <div className="endpoint-favorites-panel">
        <div className="endpoint-favorites-block">
          <div className="endpoint-favorites-header">
            <span className="muted-small">Coincidencias endpoint base</span>
          </div>
          <div className={`endpoint-favorites-scroll${baseEndpointMatches.length >= 3 ? ' endpoint-favorites-scroll-min' : ''}`}>
            {baseEndpointMatches.map((entry, index) => (
              <button
                key={`base-endpoint-match-${entry.id}`}
                type="button"
                className={`favorite-match-button favorite-summary-surface${index === activeBaseEndpointMatchIndex ? ' favorite-match-button-active' : ''}`}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => applyFavoriteBaseEndpoint(entry.baseUrl)}
                title={entry.baseUrl}
              >
                <span>{entry.name}</span>
                {entry.description ? <span className="favorite-match-url favorite-match-description">{entry.description}</span> : null}
                <span className="favorite-match-url favorite-match-command">{entry.baseUrl}</span>
              </button>
            ))}
          </div>
        </div>
      </div>
    );
  }

  function renderCommandMatches() {
    if (!isCommandEndpointFocused || hideCommandMatchesUntilEdit) {
      return null;
    }

    if (commandMatches.length === 0) {
      if (normalizedCommandEndpoint.length > 0 && contextualFavoriteCommands.length > 0) {
        return <p className="muted-small">No hay coincidencias de comando.</p>;
      }

      return null;
    }

    return (
      <div className="endpoint-favorites-panel">
        <div className="endpoint-favorites-block">
          <span className="muted-small">Coincidencias comando</span>
          <div className={`endpoint-favorites-scroll${commandMatches.length >= 3 ? ' endpoint-favorites-scroll-min' : ''}`}>
            {commandMatches.map((entry, index) => (
              <button
                key={`command-match-${entry.id}`}
                type="button"
                className={`favorite-match-button favorite-summary-surface${index === activeCommandMatchIndex ? ' favorite-match-button-active' : ''}`}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => applyFavoriteCommand(entry)}
                title={entry.command}
              >
                <span>{entry.name}</span>
                {entry.description ? <span className="favorite-match-url favorite-match-description">{entry.description}</span> : null}
                <span className="favorite-match-url favorite-match-command">{entry.command}</span>
              </button>
            ))}
          </div>
        </div>
      </div>
    );
  }

  function renderComposerMatchesPanel() {
    const baseMatchesNode = renderBaseEndpointMatches();
    const commandMatchesNode = renderCommandMatches();

    if (!baseMatchesNode && !commandMatchesNode) {
      return null;
    }

    return (
      <div className="field stretch-full endpoint-composer-suggestions-panel">
        <span>Coincidencias del constructor</span>
        <div className="endpoint-composer-matches" aria-live="polite">
          {baseMatchesNode}
          {commandMatchesNode}
        </div>
      </div>
    );
  }

  function renderFavoriteCommandsSelection() {
    if (contextualFavoriteCommands.length === 0) {
      return <p className="muted-small">No hay comandos favoritos para este metodo y entorno.</p>;
    }

    return (
      <div className="favorite-commands-selector">
        {contextualFavoriteCommands.map((entry) => {
          const orderIndex = selectedFavoriteCommandIdsOrdered.indexOf(entry.id);
          const isSelected = orderIndex >= 0;

          return (
            <label key={`favorite-command-selector-${entry.id}`} className={`favorite-command-selector-item${isSelected ? ' favorite-command-selector-item-selected' : ''}`}>
              <input
                type="checkbox"
                checked={isSelected}
                onChange={() => toggleSelectedFavoriteCommand(entry.id)}
              />
              <span className="favorite-command-selector-order">{isSelected ? orderIndex + 1 : '-'}</span>
              <span className="favorite-command-selector-text">
                <strong>{entry.name}</strong>
                <small>{entry.command}</small>
                {entry.method === 'POST' && (entry.defaultRawBody ?? '').trim() ? (
                  <small>RAW: {entry.defaultRawBody}</small>
                ) : null}
              </span>
            </label>
          );
        })}
      </div>
    );
  }

  function toggleFavoriteEndpoint(value: string, endpointMethod: HttpMethod, endpointIndex?: number) {
    const normalized = normalizeFavoriteEndpoint(value);
    if (!normalized) {
      setStatusMessage('Escribe un endpoint valido antes de anadirlo a favoritos.');
      return;
    }

    const tupleId = endpointMethod === 'POST'
      ? postEndpointTupleIds[endpointIndex ?? selectedPostEndpointIndex]
      : undefined;
    const defaultRawBody = endpointMethod === 'POST' && bodyMode === 'RAW'
      ? resolveRawBodyForPostTuple(tupleId)
      : undefined;

    setFavoriteEndpoints((current) => {
      const existing = current.find((entry) => entry.url === normalized && entry.method === endpointMethod && entry.environment === favoriteEnvironment);
      if (existing) {
        setStatusMessage(`Endpoint eliminado de favoritos: ${normalized}`);
        return current.filter((entry) => !(entry.url === normalized && entry.method === endpointMethod && entry.environment === favoriteEnvironment));
      }

      setStatusMessage(`Endpoint guardado en favoritos: ${normalized}`);
      return [{
        id: createHistoryId(),
        name: normalizeFavoriteName(createDefaultFavoriteEndpointName(normalized)),
        description: '',
        url: normalized,
        method: endpointMethod,
        defaultRawBody,
        environment: favoriteEnvironment,
        createdAt: new Date().toISOString(),
      }, ...current.filter((entry) => !(entry.url === normalized && entry.method === endpointMethod && entry.environment === favoriteEnvironment))];
    });
  }

  function applyFavoriteEndpoint(value: string, target: HttpMethod, index?: number, defaultRawBody?: string, safetyAdvice?: string, safetyCheckActive = false) {
    confirmFavoriteLoad('endpoint', value, safetyAdvice, safetyCheckActive, () => {
      if (target === 'POST') {
        const targetIndex = index ?? focusedPostEndpointIndex ?? selectedPostEndpointIndex;
        const tupleId = postEndpointTupleIds[targetIndex];
        setMethod(target);
        setPostEndpointTuples((current) => current.map((entry, entryIndex) => (entryIndex === targetIndex ? value : entry)));
        setSelectedPostEndpointIndex(targetIndex);
        setFocusedPostEndpointIndex(targetIndex);
        setEndpoint(value);
        setComposerDraftRawBody(null);
        setRawBodyText(defaultRawBody ?? '');
        if (defaultRawBody !== undefined) {
          setBodyMode('RAW');
        }
        if (tupleId) {
          setEndpointRawBodiesByTupleId((current) => ({ ...current, [tupleId]: defaultRawBody ?? '' }));
        }
        setHidePostEndpointMatchesByIndex((current) => ({ ...current, [targetIndex]: true }));
        if (activeSection !== 'composer') {
          pendingScrollRef.current = { kind: 'tuple', index: targetIndex };
        }
        setActiveSection('composer');
        setStatusMessage('Endpoint favorito cargado en Inicio (POST).');
        return;
      }

      const targetIndex = index ?? focusedGetEndpointIndex ?? selectedGetEndpointIndex;
      setMethod('GET');
      setGetEndpointTuples((current) => current.map((entry, entryIndex) => (entryIndex === targetIndex ? value : entry)));
      setHideGetEndpointMatchesByIndex((current) => ({ ...current, [targetIndex]: true }));
      if (activeSection !== 'composer') {
        pendingScrollRef.current = { kind: 'tuple', index: targetIndex };
      }
      setActiveSection('composer');
      setStatusMessage('Endpoint favorito cargado en Inicio (GET).');
    });
  }

  function updatePostEndpoint(value: string) {
    const previousValue = postEndpointTuples[selectedPostEndpointIndex] ?? '';
    const tupleId = postEndpointTupleIds[selectedPostEndpointIndex] ?? '';
    const preparedValue = value;

    const nextRuntimeParams = reconcileEditedEndpointParamValues(
      previousValue,
      preparedValue,
      tupleId ? (endpointRuntimeParamsByTupleId[tupleId] ?? pathParamValues[previousValue] ?? {}) : (pathParamValues[previousValue] ?? {}),
      tupleId || null,
      endpointRuntimeParamsByTupleId,
      pathParamValues,
    );

    const nextRuntime = tupleId
      ? { ...endpointRuntimeParamsByTupleId, [tupleId]: nextRuntimeParams }
      : endpointRuntimeParamsByTupleId;
    const nextPath = tupleId
      ? pathParamValues
      : { ...pathParamValues, [preparedValue]: nextRuntimeParams };

    const syncedState = syncMatchingParamValuesAcrossTuples(nextRuntime, nextPath);

    setPostEndpointTuples((current) => current.map((item, itemIndex) => (itemIndex === selectedPostEndpointIndex ? preparedValue : item)));
    setEndpointRuntimeParamsByTupleId(syncedState.runtimeParamsByTupleId);
    setPathParamValues(syncedState.pathParamValues);
    setEndpoint(preparedValue);
    setHidePostEndpointMatchesByIndex((current) => ({ ...current, [selectedPostEndpointIndex]: false }));
  }

  function addPostEndpointTuple() {
    keepComposerInPlace();
    const newTupleId = createHistoryId();
    setPostEndpointTuples((current) => [...current, '']);
    setPostEndpointTupleIds((current) => [...current, newTupleId]);
    setEndpointRuntimeParamsByTupleId((prev) => ({
      ...prev,
      [newTupleId]: prev[newTupleId] ?? {},
    }));
    setEndpointRawBodiesByTupleId((prev) => ({
      ...prev,
      [newTupleId]: prev[newTupleId] ?? '',
    }));
    setSelectedPostEndpointIndex(postEndpointTuples.length);
    setFocusedPostEndpointIndex(postEndpointTuples.length);
  }

  function removePostEndpointTuple(index: number) {
    setPostEndpointTuples((current) => {
      if (current.length <= 1) {
        setSelectedPostEndpointIndex(0);
        setFocusedPostEndpointIndex(null);
        setEndpoint('');
        return [''];
      }

      const next = current.filter((_, itemIndex) => itemIndex !== index);
      setSelectedPostEndpointIndex((selected) => Math.min(selected, next.length - 1));
      setFocusedPostEndpointIndex((selected) => {
        if (selected === null) {
          return null;
        }

        if (selected === index) {
          return null;
        }

        return selected > index ? selected - 1 : selected;
      });
      setHidePostEndpointMatchesByIndex((currentHidden) => {
        const remapped: Record<number, boolean> = {};
        Object.entries(currentHidden).forEach(([key, value]) => {
          const parsed = Number(key);
          if (!Number.isInteger(parsed) || parsed === index) {
            return;
          }

          const nextIndex = parsed > index ? parsed - 1 : parsed;
          remapped[nextIndex] = value;
        });
        return remapped;
      });

      return next;
    });
    setPostEndpointTupleIds((current) => {
      if (current.length <= 1) {
        return current;
      }
      const next = current.filter((_, itemIndex) => itemIndex !== index);
      setEndpointRuntimeParamsByTupleId((prev) => {
        const nextParams = { ...prev };
        delete nextParams[current[index]];
        return nextParams;
      });
      setEndpointRawBodiesByTupleId((prev) => {
        const next2 = { ...prev };
        delete next2[current[index]];
        return next2;
      });
      return next;
    });
  }

  function openEndpointParamGroupDialog(index: number) {
    const tupleEndpoint = postEndpointTuples[index] ?? '';
    const tupleId = postEndpointTupleIds[index] ?? '';
    const templateTokens = extractEndpointRuntimeParams(tupleEndpoint)
      .filter((param) => param.kind === 'template')
      .map((param) => param.name);

    if (!tupleEndpoint.trim() || !tupleId) {
      setStatusMessage('No se pudo abrir el grupo de parametros: tupla POST no valida.');
      return;
    }

    if (templateTokens.length === 0) {
      setStatusMessage('Esta tupla no tiene placeholders {{token}} para agrupar parametros.');
      return;
    }

    setEndpointParamGroupDialog({
      targetMethod: 'POST',
      tupleIndex: index,
      tupleId,
      endpoint: tupleEndpoint,
      tokens: templateTokens,
      mode: templateTokens.length >= 2 ? 'relations' : 'single',
      selectedToken: templateTokens[0],
      blockText: '',
      tokenBlocks: Object.fromEntries(templateTokens.map((token) => [token, ''])),
      relations: templateTokens.length >= 2
        ? [{ id: createHistoryId(), sourceToken: templateTokens[0], targetToken: templateTokens[1] }]
        : [],
    });
  }

  function closeEndpointParamGroupDialog() {
    setEndpointParamGroupDialog(null);
  }

  function openGetEndpointParamGroupDialog(index: number) {
    const tupleEndpoint = getEndpointTuples[index] ?? '';
    let tupleId = getEndpointTupleIds[index] ?? '';
    const templateTokens = extractEndpointRuntimeParams(tupleEndpoint)
      .filter((param) => param.kind === 'template')
      .map((param) => param.name);

    if (!tupleEndpoint.trim()) {
      setStatusMessage('No se pudo abrir el grupo de parametros: tupla GET no valida.');
      return;
    }

    if (!tupleId) {
      tupleId = createHistoryId();
      setGetEndpointTupleIds((current) => {
        const next = [...current];
        while (next.length <= index) {
          next.push(createHistoryId());
        }
        next[index] = tupleId;
        return next;
      });
    }

    if (templateTokens.length === 0) {
      setStatusMessage('Esta tupla no tiene placeholders {{token}} para agrupar parametros.');
      return;
    }

    setEndpointParamGroupDialog({
      targetMethod: 'GET',
      tupleIndex: index,
      tupleId,
      endpoint: tupleEndpoint,
      tokens: templateTokens,
      mode: templateTokens.length >= 2 ? 'relations' : 'single',
      selectedToken: templateTokens[0],
      blockText: '',
      tokenBlocks: Object.fromEntries(templateTokens.map((token) => [token, ''])),
      relations: templateTokens.length >= 2
        ? [{ id: createHistoryId(), sourceToken: templateTokens[0], targetToken: templateTokens[1] }]
        : [],
    });
  }

  function applyEndpointParamGroupDialog() {
    if (!endpointParamGroupDialog) {
      return;
    }

    let groupedValues: string[] = [];
    let assignments: Array<Record<string, string>> = [];

    if (endpointParamGroupDialog.mode === 'relations' && endpointParamGroupDialog.tokens.length >= 2) {
      const tokenValuesByToken = Object.fromEntries(
        endpointParamGroupDialog.tokens.map((token) => [token, parseParameterGroupBlock(endpointParamGroupDialog.tokenBlocks[token] ?? '')]),
      );
      const relationResult = buildEndpointParamAssignmentsFromRelations(
        endpointParamGroupDialog.tokens,
        endpointParamGroupDialog.relations,
        tokenValuesByToken,
      );

      if (!relationResult.ok) {
        setStatusMessage(relationResult.message);
        return;
      }

      assignments = relationResult.assignments;
    } else {
      groupedValues = parseParameterGroupBlock(endpointParamGroupDialog.blockText);
      if (groupedValues.length === 0) {
        setStatusMessage('El bloque no contiene valores validos para generar tuplas.');
        return;
      }
    }

    const sourceIndex = endpointParamGroupDialog.tupleIndex;
    const sourceEndpoint = endpointParamGroupDialog.targetMethod === 'GET'
      ? (getEndpointTuples[sourceIndex] ?? '')
      : (postEndpointTuples[sourceIndex] ?? '');
    const sourceTupleId = endpointParamGroupDialog.targetMethod === 'GET'
      ? (getEndpointTupleIds[sourceIndex] ?? '')
      : (postEndpointTupleIds[sourceIndex] ?? '');

    if (!sourceEndpoint || !sourceTupleId) {
      setStatusMessage('La tupla origen ya no esta disponible.');
      closeEndpointParamGroupDialog();
      return;
    }

    const sourceParams = endpointRuntimeParamsByTupleId[sourceTupleId] ?? pathParamValues[sourceEndpoint] ?? {};
    if (endpointParamGroupDialog.mode === 'relations' && endpointParamGroupDialog.tokens.length >= 2) {
      assignments = assignments.filter((assignment) => (
        !endpointParamGroupDialog.tokens.every((token) => (
          (assignment[token] ?? sourceParams[token] ?? '') === (sourceParams[token] ?? '')
        ))
      ));
    } else {
      groupedValues = groupedValues.filter((value) => value !== (sourceParams[endpointParamGroupDialog.selectedToken] ?? ''));
    }

    const involvedTokens = endpointParamGroupDialog.mode === 'relations' && endpointParamGroupDialog.tokens.length >= 2
      ? Array.from(new Set(endpointParamGroupDialog.relations.flatMap((relation) => [relation.sourceToken, relation.targetToken])))
      : [endpointParamGroupDialog.selectedToken];
    const shouldDropSourceTuple = involvedTokens.every((token) => (sourceParams[token] ?? '').trim() === '');
    const generationCount = endpointParamGroupDialog.mode === 'relations' && endpointParamGroupDialog.tokens.length >= 2
      ? assignments.length
      : groupedValues.length;
    if (generationCount === 0) {
      setStatusMessage('No hay combinaciones nuevas: los valores ya están representados en la tupla origen.');
      closeEndpointParamGroupDialog();
      return;
    }

    const newTupleIds = Array.from({ length: generationCount }, () => createHistoryId());
    pendingScrollRef.current = { kind: 'grouped' };

    const currentEndpointsForMethod = endpointParamGroupDialog.targetMethod === 'GET' ? getEndpointTuples : postEndpointTuples;
    const contextEndpoints = shouldDropSourceTuple
      ? currentEndpointsForMethod.filter((_, idx) => idx !== sourceIndex)
      : [...currentEndpointsForMethod];
    const parameterNamesByValue = new Map<string, Map<string, string>>();
    const usedParameterNames = new Set<string>();
    contextEndpoints.forEach((existingEndpoint) => {
      extractEndpointRuntimeParams(existingEndpoint).forEach(({ name }) => usedParameterNames.add(name));
    });
    const originalTokens = extractEndpointRuntimeParams(sourceEndpoint).map((param) => param.name);
    originalTokens.forEach((token) => {
      const value = sourceParams[token] ?? '';
      const namesByValue = parameterNamesByValue.get(token) ?? new Map<string, string>();
      namesByValue.set(value, token);
      parameterNamesByValue.set(token, namesByValue);
    });

    const newEndpoints: string[] = [];
    for (let valueIndex = 0; valueIndex < generationCount; valueIndex += 1) {
      const assignment = endpointParamGroupDialog.mode === 'relations' && endpointParamGroupDialog.tokens.length >= 2
        ? assignments[valueIndex] ?? {}
        : { [endpointParamGroupDialog.selectedToken]: groupedValues[valueIndex] ?? '' };
      const renameMap = new Map<string, string>();

      originalTokens.forEach((token) => {
        const value = assignment[token] ?? sourceParams[token] ?? '';
        const namesByValue = parameterNamesByValue.get(token) ?? new Map<string, string>();
        let parameterName = namesByValue.get(value);

        if (!parameterName) {
          parameterName = token;
          let suffix = 1;
          while (usedParameterNames.has(parameterName)) {
            parameterName = `${token}${suffix}`;
            suffix += 1;
          }
          namesByValue.set(value, parameterName);
          parameterNamesByValue.set(token, namesByValue);
          usedParameterNames.add(parameterName);
        }

        renameMap.set(token, parameterName);
      });

      let renamedEndpoint = sourceEndpoint.replace(/:([A-Za-z_][A-Za-z0-9_]*)/g, (match, name: string) => {
        const nextName = renameMap.get(name);
        return nextName && nextName !== name ? match.replace(name, nextName) : match;
      });
      renamedEndpoint = renamedEndpoint.replace(genericPlaceholderPattern, (match, rawToken: string) => {
        const token = rawToken.trim();
        const nextName = renameMap.get(token);
        return nextName && nextName !== token ? `{{${nextName}}}` : match;
      });
      newEndpoints.push(renamedEndpoint);
    }

    // Capture dialog state for use inside closures (TypeScript narrowing).
    const dialogSnapshot = endpointParamGroupDialog;

    function buildGroupTupleParams(valueIndex: number): Record<string, string> {
      const renamedEndpoint = newEndpoints[valueIndex] ?? sourceEndpoint;
      const renamedTokens = extractEndpointRuntimeParams(renamedEndpoint).map((p) => p.name);

      const remapped: Record<string, string> = {};
      originalTokens.forEach((orig, i) => {
        const key = renamedTokens[i] ?? orig;
        remapped[key] = sourceParams[orig] ?? '';
      });

      if (dialogSnapshot.mode === 'relations' && dialogSnapshot.tokens.length >= 2) {
        Object.entries(assignments[valueIndex] ?? {}).forEach(([orig, val]) => {
          const idx = originalTokens.indexOf(orig);
          const key = idx >= 0 ? (renamedTokens[idx] ?? orig) : orig;
          remapped[key] = val;
        });
      } else {
        const selIdx = originalTokens.indexOf(dialogSnapshot.selectedToken);
        const renamedSelected = selIdx >= 0 ? (renamedTokens[selIdx] ?? dialogSnapshot.selectedToken) : dialogSnapshot.selectedToken;
        remapped[renamedSelected] = groupedValues[valueIndex] ?? '';
      }

      return remapped;
    }

    if (endpointParamGroupDialog.targetMethod === 'GET') {
      setGetEndpointTuples((current) => {
        if (shouldDropSourceTuple) {
          return [...current.filter((_, idx) => idx !== sourceIndex), ...newEndpoints];
        }

        return [...current, ...newEndpoints];
      });

      setGetEndpointTupleIds((current) => {
        if (shouldDropSourceTuple) {
          return [...current.filter((_, idx) => idx !== sourceIndex), ...newTupleIds];
        }

        return [...current, ...newTupleIds];
      });

      setEndpointRuntimeParamsByTupleId((prev) => {
        const next = { ...prev };

        if (shouldDropSourceTuple) {
          delete next[sourceTupleId];
        }

        newTupleIds.forEach((tupleId, valueIndex) => {
          next[tupleId] = buildGroupTupleParams(valueIndex);
        });

        return next;
      });

      const nextSelectedIndex = shouldDropSourceTuple ? Math.max(0, getEndpointTuples.length - 1) : getEndpointTuples.length;
      setSelectedGetEndpointIndex(nextSelectedIndex);
      setFocusedGetEndpointIndex(nextSelectedIndex);
    } else {
      const sourceRaw = resolveRawBodyForPostTuple(sourceTupleId);

      setPostEndpointTuples((current) => {
        if (shouldDropSourceTuple) {
          return [...current.filter((_, idx) => idx !== sourceIndex), ...newEndpoints];
        }

        return [...current, ...newEndpoints];
      });

      setPostEndpointTupleIds((current) => {
        if (shouldDropSourceTuple) {
          return [...current.filter((_, idx) => idx !== sourceIndex), ...newTupleIds];
        }

        return [...current, ...newTupleIds];
      });

      setEndpointRawBodiesByTupleId((prev) => {
        const next = { ...prev };

        if (shouldDropSourceTuple) {
          delete next[sourceTupleId];
        }

        newTupleIds.forEach((tupleId) => {
          next[tupleId] = sourceRaw;
        });

        return next;
      });

      setEndpointRuntimeParamsByTupleId((prev) => {
        const next = { ...prev };

        if (shouldDropSourceTuple) {
          delete next[sourceTupleId];
        }

        newTupleIds.forEach((tupleId, valueIndex) => {
          next[tupleId] = buildGroupTupleParams(valueIndex);
        });

        return next;
      });

      const nextSelectedIndex = shouldDropSourceTuple ? Math.max(0, postEndpointTuples.length - 1) : postEndpointTuples.length;
      setSelectedPostEndpointIndex(nextSelectedIndex);
      setFocusedPostEndpointIndex(nextSelectedIndex);
    }

    if (endpointParamGroupDialog.mode === 'relations' && endpointParamGroupDialog.tokens.length >= 2) {
      setStatusMessage(`Se generaron ${generationCount} tuplas con ${endpointParamGroupDialog.relations.length} relacion(es) de parametros.${shouldDropSourceTuple ? ' Se elimino la tupla origen incompleta.' : ''}`);
    } else {
      setStatusMessage(`Se generaron ${groupedValues.length} tuplas para {{${endpointParamGroupDialog.selectedToken}}}.${shouldDropSourceTuple ? ' Se elimino la tupla origen incompleta.' : ''}`);
    }
    closeEndpointParamGroupDialog();
  }

  function renameFavoriteBaseEndpoint(id: string, name: string) {
    setFavoriteBaseEndpoints((current) => current.map((entry) => (
      entry.id === id ? { ...entry, name: name.slice(0, MAX_FAVORITE_NAME_LENGTH) } : entry
    )));
  }

  function setFavoriteBaseEndpointEnvironment(id: string, environment: FavoriteEnvironment) {
    setFavoriteBaseEndpoints((current) => current.map((entry) => (
      entry.id === id ? { ...entry, environment } : entry
    )));
  }

  function updateFavoriteBaseEndpointDescription(id: string, description: string) {
    if (editingFavoriteBaseDescriptionId !== id) {
      return;
    }

    setFavoriteBaseDescriptionDraft(description);
  }

  function clampFavoriteBaseEndpointDescription(id: string) {
    if (editingFavoriteBaseDescriptionId !== id) {
      return;
    }

    const normalizedDescription = normalizeRestDescription(favoriteBaseDescriptionDraft);
    setFavoriteBaseEndpoints((current) => current.map((entry) => (
      entry.id === id ? { ...entry, description: normalizedDescription } : entry
    )));

    if (favoriteBaseDescriptionDraft.length > MAX_REST_DESCRIPTION_LENGTH) {
      setStatusMessage(`La descripcion se recorto a ${MAX_REST_DESCRIPTION_LENGTH} caracteres.`);
    }

    setEditingFavoriteBaseDescriptionId(null);
    setFavoriteBaseDescriptionDraft('');
  }

  function cancelFavoriteBaseEndpointDescriptionEdit(id: string) {
    if (editingFavoriteBaseDescriptionId !== id) {
      return;
    }

    setEditingFavoriteBaseDescriptionId(null);
    setFavoriteBaseDescriptionDraft('');
  }

  function commitFavoriteBaseEndpointName(id: string) {
    setFavoriteBaseEndpoints((current) => current.map((entry) => {
      if (entry.id !== id) {
        return entry;
      }

      const normalizedName = normalizeFavoriteNameOnSave(entry.name);
      if (!normalizedName.trim()) {
        setStatusMessage('El endpoint base favorito necesita un nombre visible.');
        return entry;
      }

      return { ...entry, name: normalizedName };
    }));
  }

  function renameFavoriteCommand(id: string, name: string) {
    setFavoriteCommands((current) => current.map((entry) => (
      entry.id === id ? { ...entry, name: name.slice(0, MAX_FAVORITE_NAME_LENGTH) } : entry
    )));
  }

  function updateFavoriteCommandDescription(id: string, description: string) {
    if (editingFavoriteCommandDescriptionId !== id) {
      return;
    }

    setFavoriteCommandDescriptionDraft(description);
  }

  function clampFavoriteCommandDescription(id: string) {
    if (editingFavoriteCommandDescriptionId !== id) {
      return;
    }

    const normalizedDescription = normalizeRestDescription(favoriteCommandDescriptionDraft);
    setFavoriteCommands((current) => current.map((entry) => (
      entry.id === id ? { ...entry, description: normalizedDescription } : entry
    )));

    if (favoriteCommandDescriptionDraft.length > MAX_REST_DESCRIPTION_LENGTH) {
      setStatusMessage(`La descripcion se recorto a ${MAX_REST_DESCRIPTION_LENGTH} caracteres.`);
    }

    setEditingFavoriteCommandDescriptionId(null);
    setFavoriteCommandDescriptionDraft('');
  }

  function cancelFavoriteCommandDescriptionEdit(id: string) {
    if (editingFavoriteCommandDescriptionId !== id) {
      return;
    }

    setEditingFavoriteCommandDescriptionId(null);
    setFavoriteCommandDescriptionDraft('');
  }

  function commitFavoriteCommandName(id: string) {
    setFavoriteCommands((current) => current.map((entry) => {
      if (entry.id !== id) {
        return entry;
      }

      const normalizedName = normalizeFavoriteNameOnSave(entry.name);
      if (!normalizedName.trim()) {
        setStatusMessage('El comando favorito necesita un nombre visible.');
        return entry;
      }

      return { ...entry, name: normalizedName };
    }));
  }

  function renameFavoriteEndpoint(id: string, name: string) {
    setFavoriteEndpoints((current) => current.map((entry) => (
      entry.id === id ? { ...entry, name: name.slice(0, MAX_FAVORITE_NAME_LENGTH) } : entry
    )));
  }

  function commitFavoriteEndpointName(id: string) {
    setFavoriteEndpoints((current) => current.map((entry) => {
      if (entry.id !== id) {
        return entry;
      }

      const normalizedName = normalizeFavoriteNameOnSave(entry.name);
      if (!normalizedName.trim()) {
        setStatusMessage('El favorito necesita un nombre visible.');
        return entry;
      }

      return { ...entry, name: normalizedName };
    }));
  }

  function updateFavoriteEndpointDescription(id: string, description: string) {
    setFavoriteEndpoints((current) => current.map((entry) => (entry.id === id ? { ...entry, description } : entry)));
  }

  function clampFavoriteEndpointDescription(id: string) {
    setFavoriteEndpoints((current) => {
      let truncated = false;
      const next = current.map((entry) => {
        if (entry.id !== id) {
          return entry;
        }

        if (entry.description.length <= MAX_REST_DESCRIPTION_LENGTH) {
          return entry;
        }

        truncated = true;
        return { ...entry, description: normalizeRestDescription(entry.description) };
      });

      if (truncated) {
        setStatusMessage(`La descripcion se recorto a ${MAX_REST_DESCRIPTION_LENGTH} caracteres.`);
      }

      return next;
    });
  }

  function openFavoriteDescriptionDialog(favorite: FavoriteEndpointEntry) {
    descriptionReturnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setDescriptionDialog({
      favoriteId: favorite.id,
      currentValue: favorite.description,
      title: 'Anadir descripcion REST',
    });
    setDescriptionDraft(favorite.description);
  }

  function closeFavoriteDescriptionDialog() {
    setDescriptionDialog(null);
    setDescriptionDraft('');
    const focusTarget = descriptionReturnFocusRef.current;
    descriptionReturnFocusRef.current = null;
    window.requestAnimationFrame(() => {
      if (focusTarget?.isConnected) {
        focusTarget.focus();
      }
    });
  }

  function saveFavoriteDescriptionDialog() {
    if (!descriptionDialog) {
      return;
    }

    const trimmedDraft = descriptionDraft.trim();
    const normalizedDescription = normalizeRestDescription(trimmedDraft);
    updateFavoriteEndpointDescription(descriptionDialog.favoriteId, normalizedDescription);
    if (trimmedDraft.length > MAX_REST_DESCRIPTION_LENGTH) {
      setStatusMessage(`La descripcion se recorto a ${MAX_REST_DESCRIPTION_LENGTH} caracteres.`);
    } else {
      setStatusMessage('Descripcion del favorito actualizada.');
    }
    closeFavoriteDescriptionDialog();
  }

  function setFavoriteEndpointEnvironment(id: string, environment: FavoriteEnvironment) {
    setFavoriteEndpoints((current) => current.map((entry) => (entry.id === id ? { ...entry, environment } : entry)));
  }

  function buildFavoriteRequestEntryFromPreview(preview: RequestPreview, source: FavoriteRequestEntry['source']): FavoriteRequestEntry {
    return {
      id: createHistoryId(),
      name: normalizeFavoriteName(createFavoriteRequestName(preview.method, preview.url)),
      description: '',
      createdAt: new Date().toISOString(),
      source,
      environment: favoriteEnvironment,
      method: preview.method,
      url: preview.url,
      headers: preview.headers,
      query: preview.query,
      bodyMode: preview.bodyMode,
      body: preview.body,
      timeoutMs,
      allowInsecureTls,
    };
  }

  function appendFavoriteRequest(entry: FavoriteRequestEntry) {
    setFavoriteRequests((current) => [entry, ...current.filter((item) => item.url !== entry.url || item.method !== entry.method || item.name !== entry.name)]);
  }

  function saveCurrentRequestAsFavorite() {
    try {
      const preview = method === 'GET'
        ? createRequestPreview({ rowNumber: 1, cells: [selectedGetEndpoint], fields: { endpoint: selectedGetEndpoint, col1: selectedGetEndpoint } }, selectedGetEndpoint)
        : previewRow
          ? createRequestPreview(previewRow)
          : null;

      if (!preview) {
        throw new Error('No hay una solicitud concreta lista para guardar como favorita.');
      }

      const favorite = buildFavoriteRequestEntryFromPreview(preview, 'composer');
      appendFavoriteRequest(favorite);
      setStatusMessage(`Peticion favorita guardada: ${favorite.name}`);
    } catch (error) {
      setStatusMessage(error instanceof Error ? error.message : 'No se pudo guardar la peticion favorita.');
    }
  }

  function saveHistoryEntryAsFavorite(entry: RequestHistoryEntry) {
    const favorite: FavoriteRequestEntry = {
      id: createHistoryId(),
      name: normalizeFavoriteName(entry.name),
      description: '',
      createdAt: new Date().toISOString(),
      source: 'history',
      environment: favoriteEnvironment,
      method: entry.method,
      url: entry.url,
      headers: entry.headers,
      query: entry.query,
      bodyMode: entry.bodyMode,
      body: entry.body,
      timeoutMs,
      allowInsecureTls,
    };

    appendFavoriteRequest(favorite);
    setStatusMessage(`Peticion del historial guardada en favoritos: ${entry.name}`);
  }

  function removeFavoriteRequest(id: string) {
    setFavoriteRequests((current) => current.filter((entry) => entry.id !== id));
  }

  function renameFavoriteRequest(id: string, name: string) {
    setFavoriteRequests((current) => current.map((entry) => (
      entry.id === id ? { ...entry, name: name.slice(0, MAX_FAVORITE_NAME_LENGTH) } : entry
    )));
  }

  function commitFavoriteRequestName(id: string) {
    setFavoriteRequests((current) => current.map((entry) => {
      if (entry.id !== id) {
        return entry;
      }

      const normalizedName = normalizeFavoriteNameOnSave(entry.name);
      if (!normalizedName.trim()) {
        setStatusMessage('La peticion favorita necesita un nombre visible.');
        return entry;
      }

      return { ...entry, name: normalizedName };
    }));
  }

  function updateFavoriteRequestDescription(id: string, description: string) {
    setFavoriteRequests((current) => current.map((entry) => (entry.id === id ? { ...entry, description } : entry)));
  }

  function clampFavoriteRequestDescription(id: string) {
    setFavoriteRequests((current) => {
      let truncated = false;
      const next = current.map((entry) => {
        if (entry.id !== id) {
          return entry;
        }

        if (entry.description.length <= MAX_REST_DESCRIPTION_LENGTH) {
          return entry;
        }

        truncated = true;
        return { ...entry, description: normalizeRestDescription(entry.description) };
      });

      if (truncated) {
        setStatusMessage(`La descripcion se recorto a ${MAX_REST_DESCRIPTION_LENGTH} caracteres.`);
      }

      return next;
    });
  }

  function renderDescriptionCounter(value: string) {
    const currentLength = value.length;
    const overflow = currentLength > MAX_REST_DESCRIPTION_LENGTH ? value.slice(MAX_REST_DESCRIPTION_LENGTH) : '';
    const visibleOverflow = overflow.length > 28 ? `${overflow.slice(0, 28)}...` : overflow;

    return (
      <p className={`description-counter${overflow ? ' description-counter-warning' : ''}`}>
        <span>{Math.min(currentLength, MAX_REST_DESCRIPTION_LENGTH)}/{MAX_REST_DESCRIPTION_LENGTH}</span>
        {overflow ? (
          <span className="description-counter-overflow" title={overflow} aria-label="Caracteres excedidos">
            {visibleOverflow}
          </span>
        ) : null}
      </p>
    );
  }

  function setFavoriteRequestEnvironment(id: string, environment: FavoriteEnvironment) {
    setFavoriteRequests((current) => current.map((entry) => (entry.id === id ? { ...entry, environment } : entry)));
  }

  async function exportFavoriteRequests() {
    if (favoriteRequests.length === 0) {
      setStatusMessage('No hay peticiones favoritas para exportar.');
      return;
    }

    const payload: FavoriteRequestsExportFile = {
      schema: 'postais.favoriteRequests.v1',
      exportedAt: new Date().toISOString(),
      items: sortFavoriteRequestEntries(favoriteRequests),
    };

    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const filename = `postais-favorite-requests-${stamp}.json`;
    const serialized = JSON.stringify(payload, null, 2);

    try {
      if (window.postais?.saveTextFile) {
        const saved = await window.postais.saveTextFile({
          suggestedName: filename,
          title: 'Exportar peticiones favoritas JSON',
          content: serialized,
        });

        if (saved.ok) {
          setStatusMessage(`${favoriteRequests.length} peticion(es) favorita(s) exportadas.`);
          return;
        }

        if (saved.canceled) {
          setStatusMessage('Exportacion cancelada por el usuario.');
          return;
        }

        throw new Error(saved.error || 'No se pudo guardar el archivo JSON.');
      }

      triggerJsonDownload(serialized, filename);
      setStatusMessage(`${favoriteRequests.length} peticion(es) favorita(s) exportadas.`);
    } catch (error) {
      setStatusMessage(error instanceof Error ? error.message : 'No se pudieron exportar las peticiones favoritas.');
    }
  }

  async function importFavoriteRequests(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) {
      return;
    }

    try {
      const content = await file.text();
      const parsed = JSON.parse(content) as FavoriteRequestsExportFile;
      if (parsed.schema !== 'postais.favoriteRequests.v1' || !Array.isArray(parsed.items)) {
        throw new Error('El archivo no corresponde al formato de favoritos de peticiones de PostAIS.');
      }

      let trimmedDescriptionCount = 0;

      const imported = parsed.items
        .filter((item): item is FavoriteRequestEntry => !!item && typeof item === 'object' && typeof item.id === 'string' && typeof item.name === 'string' && isHttpMethod(item.method) && typeof item.url === 'string' && isBodyMode(item.bodyMode))
        .map((item) => {
          const sourceDescription = typeof item.description === 'string' ? item.description : '';
          const normalizedDescription = normalizeRestDescription(sourceDescription);
          if (sourceDescription.length > MAX_REST_DESCRIPTION_LENGTH) {
            trimmedDescriptionCount += 1;
          }

          return {
            ...item,
            id: createHistoryId(),
            createdAt: new Date().toISOString(),
            description: normalizedDescription,
            environment: isFavoriteEnvironment(item.environment) ? item.environment : 'PROD',
          };
        });

      if (imported.length === 0) {
        throw new Error('No se detectaron peticiones favoritas validas en el archivo.');
      }

      setFavoriteRequests((current) => [...imported, ...current]);
      if (trimmedDescriptionCount > 0) {
        setStatusMessage(`${imported.length} peticion(es) favorita(s) importadas. ${trimmedDescriptionCount} descripcion(es) se recortaron a ${MAX_REST_DESCRIPTION_LENGTH} caracteres.`);
      } else {
        setStatusMessage(`${imported.length} peticion(es) favorita(s) importadas.`);
      }
    } catch (error) {
      setStatusMessage(error instanceof Error ? error.message : 'No se pudieron importar los favoritos de peticiones.');
    } finally {
      event.target.value = '';
    }
  }

  async function exportFavoriteBaseEndpoints() {
    if (favoriteBaseEndpoints.length === 0 && favoriteEndpoints.length === 0) {
      setStatusMessage('No hay endpoints favoritos para exportar.');
      return;
    }

    const payload: FavoriteEndpointsExportFile = {
      schema: 'postais.favoriteEndpoints.v2',
      exportedAt: new Date().toISOString(),
      items: favoriteBaseEndpoints,
      favoriteEndpoints,
    };

    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const filename = `postais-favorite-endpoints-${stamp}.json`;
    const serialized = JSON.stringify(payload, null, 2);

    try {
      if (window.postais?.saveTextFile) {
        const saved = await window.postais.saveTextFile({
          suggestedName: filename,
          title: 'Exportar endpoints favoritos JSON',
          content: serialized,
        });

        if (saved.ok) {
          setStatusMessage(`${favoriteBaseEndpoints.length} endpoint(s) base y ${favoriteEndpoints.length} endpoint(s) completo(s) exportados.`);
          return;
        }

        if (saved.canceled) {
          setStatusMessage('Exportacion cancelada por el usuario.');
          return;
        }

        throw new Error(saved.error || 'No se pudo guardar el archivo JSON.');
      }

      triggerJsonDownload(serialized, filename);
      setStatusMessage(`${favoriteBaseEndpoints.length} endpoint(s) base y ${favoriteEndpoints.length} endpoint(s) completo(s) exportados.`);
    } catch (error) {
      setStatusMessage(error instanceof Error ? error.message : 'No se pudieron exportar los endpoints favoritos.');
    }
  }

  async function importFavoriteBaseEndpoints(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) {
      return;
    }

    try {
      const content = await file.text();
      const parsed = JSON.parse(content) as FavoriteEndpointsExportFile;
      const isLegacyFormat = parsed.schema === 'postais.favoriteBaseEndpoints.v1' && Array.isArray(parsed.items);
      const isCombinedFormat = parsed.schema === 'postais.favoriteEndpoints.v2'
        && Array.isArray(parsed.items)
        && Array.isArray(parsed.favoriteEndpoints);
      if (!isLegacyFormat && !isCombinedFormat) {
        throw new Error('El archivo no corresponde al formato de endpoints favoritos de PostAIS.');
      }

      const importedBaseEndpoints = (parsed.items ?? [])
        .filter((item): item is FavoriteBaseEndpointEntry => !!item && typeof item === 'object' && typeof item.baseUrl === 'string')
        .map((item) => ({
          ...item,
          environment: isFavoriteEnvironment(item.environment) ? item.environment : 'PROD',
          id: createHistoryId(),
          createdAt: new Date().toISOString(),
          name: normalizeFavoriteName(item.name || createDefaultFavoriteBaseEndpointName(item.baseUrl)),
          description: normalizeRestDescription(typeof item.description === 'string' ? item.description : ''),
          baseUrl: normalizeFavoriteBaseEndpoint(item.baseUrl),
        }))
        .filter((item) => item.baseUrl !== '');

      const importedFavoriteEndpoints = (parsed.favoriteEndpoints ?? [])
        .filter((item): item is FavoriteEndpointEntry => !!item && typeof item === 'object' && typeof item.url === 'string')
        .map((item) => toFavoriteEndpointEntry(item))
        .filter((item): item is FavoriteEndpointEntry => item !== null)
        .map((item) => ({ ...item, id: createHistoryId(), createdAt: new Date().toISOString() }));

      if (importedBaseEndpoints.length === 0 && importedFavoriteEndpoints.length === 0) {
        throw new Error('No se detectaron endpoints base ni endpoints completos validos en el archivo.');
      }

      const buildBaseKey = (entry: FavoriteBaseEndpointEntry) => [
        entry.environment,
        normalizeFavoriteBaseEndpoint(entry.baseUrl),
        normalizeRestDescription(entry.description ?? ''),
      ].join('|');

      const existingBaseKeys = new Set(favoriteBaseEndpoints.map(buildBaseKey));
      const uniqueImportedBaseEndpoints: FavoriteBaseEndpointEntry[] = [];
      let skippedBaseDuplicates = 0;

      importedBaseEndpoints.forEach((entry) => {
        const key = buildBaseKey(entry);
        if (existingBaseKeys.has(key)) {
          skippedBaseDuplicates += 1;
          return;
        }

        existingBaseKeys.add(key);
        uniqueImportedBaseEndpoints.push(entry);
      });

      const buildFavoriteEndpointKey = (entry: FavoriteEndpointEntry) => [
        entry.url,
        entry.method,
        entry.environment,
      ].join('|');
      const uniqueImportedFavoriteEndpoints = importedFavoriteEndpoints.filter((entry, index, entries) => (
        entries.findIndex((candidate) => buildFavoriteEndpointKey(candidate) === buildFavoriteEndpointKey(entry)) === index
      ));
      const skippedFavoriteDuplicates = importedFavoriteEndpoints.length - uniqueImportedFavoriteEndpoints.length;
      const updatedFavoriteCount = uniqueImportedFavoriteEndpoints.filter((entry) => (
        favoriteEndpoints.some((candidate) => buildFavoriteEndpointKey(candidate) === buildFavoriteEndpointKey(entry))
      )).length;

      if (uniqueImportedBaseEndpoints.length > 0) {
        setFavoriteBaseEndpoints((current) => [...uniqueImportedBaseEndpoints, ...current]);
      }

      if (uniqueImportedFavoriteEndpoints.length > 0) {
        setFavoriteEndpoints((current) => {
          const next = [...current];
          uniqueImportedFavoriteEndpoints.forEach((entry) => {
            const existingIndex = next.findIndex((candidate) => (
              buildFavoriteEndpointKey(candidate) === buildFavoriteEndpointKey(entry)
            ));
            if (existingIndex < 0) {
              next.unshift(entry);
            } else {
              next[existingIndex] = { ...next[existingIndex], ...entry, id: next[existingIndex].id };
            }
          });
          return next;
        });
      }

      const importedCount = uniqueImportedBaseEndpoints.length + uniqueImportedFavoriteEndpoints.length;
      const skippedDuplicates = skippedBaseDuplicates + skippedFavoriteDuplicates;
      setStatusMessage(`${uniqueImportedBaseEndpoints.length} endpoint(s) base y ${uniqueImportedFavoriteEndpoints.length - updatedFavoriteCount} endpoint(s) completo(s) importados; ${updatedFavoriteCount} favorito(s) completo(s) actualizados. ${skippedDuplicates} duplicado(s) omitido(s).`);
      if (importedCount === 0 && updatedFavoriteCount === 0) {
        setStatusMessage(`No se añadieron endpoints; ${skippedDuplicates} duplicado(s) omitido(s).`);
      }
    } catch (error) {
      setStatusMessage(error instanceof Error ? error.message : 'No se pudieron importar los endpoints favoritos.');
    } finally {
      event.target.value = '';
    }
  }

  async function exportFavoriteCommands() {
    if (favoriteCommands.length === 0) {
      setStatusMessage('No hay comandos favoritos para exportar.');
      return;
    }

    const commandsToExport = [...favoriteCommands];

    const payload: FavoriteCommandsExportFile = {
      schema: 'postais.favoriteCommands.v1',
      exportedAt: new Date().toISOString(),
      items: commandsToExport,
    };

    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const filename = `postais-favorite-commands-ALL-${stamp}.json`;
    const serialized = JSON.stringify(payload, null, 2);

    try {
      if (window.postais?.saveTextFile) {
        const saved = await window.postais.saveTextFile({
          suggestedName: filename,
          title: 'Exportar comandos favoritos JSON',
          content: serialized,
        });

        if (saved.ok) {
          setStatusMessage(`${commandsToExport.length} comando(s) favorito(s) exportados (todos los métodos REST).`);
          return;
        }

        if (saved.canceled) {
          setStatusMessage('Exportacion cancelada por el usuario.');
          return;
        }

        throw new Error(saved.error || 'No se pudo guardar el archivo JSON.');
      }

      triggerJsonDownload(serialized, filename);
      setStatusMessage(`${commandsToExport.length} comando(s) favorito(s) exportados (todos los métodos REST).`);
    } catch (error) {
      setStatusMessage(error instanceof Error ? error.message : 'No se pudieron exportar los comandos favoritos.');
    }
  }

  async function importFavoriteCommands(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) {
      return;
    }

    try {
      const content = await file.text();
      const parsed = JSON.parse(content) as FavoriteCommandsExportFile;
      if (parsed.schema !== 'postais.favoriteCommands.v1' || !Array.isArray(parsed.items)) {
        throw new Error('El archivo no corresponde al formato de comandos favoritos de PostAIS.');
      }

      const imported = parsed.items
        .filter((item): item is FavoriteCommandEntry => !!item && typeof item === 'object' && typeof item.command === 'string' && isHttpMethod(item.method))
        .map((item) => ({
          ...item,
          environment: undefined,
          id: createHistoryId(),
          createdAt: new Date().toISOString(),
          name: normalizeFavoriteName(item.name || createDefaultFavoriteCommandName(item.command)),
          description: normalizeRestDescription(typeof item.description === 'string' ? item.description : ''),
          command: normalizeFavoriteCommand(item.command),
          method: item.method,
          defaultRawBody: typeof item.defaultRawBody === 'string' ? item.defaultRawBody : '',
          safetyAdvice: typeof item.safetyAdvice === 'string' ? item.safetyAdvice : '',
          safetyCheckActive: typeof item.safetyCheckActive === 'boolean' ? item.safetyCheckActive : undefined,
          postResponseScript: typeof item.postResponseScript === 'string' ? item.postResponseScript : '',
        }))
        .filter((item) => item.command !== '');

      if (imported.length === 0) {
        throw new Error('No se detectaron comandos favoritos validos en el archivo.');
      }

      const buildKey = (entry: FavoriteCommandEntry) => [
        entry.method,
        normalizeFavoriteCommand(entry.command),
        entry.defaultRawBody ?? '',
        entry.safetyAdvice ?? '',
        entry.safetyCheckActive === undefined ? '' : String(entry.safetyCheckActive),
        normalizeRestDescription(entry.description ?? ''),
        entry.postResponseScript ?? '',
      ].join('|');

      const existingKeys = new Set(favoriteCommands.map(buildKey));
      const uniqueImported: FavoriteCommandEntry[] = [];
      let skippedDuplicates = 0;

      imported.forEach((entry) => {
        const key = buildKey(entry);
        if (existingKeys.has(key)) {
          skippedDuplicates += 1;
          return;
        }

        existingKeys.add(key);
        uniqueImported.push(entry);
      });

      if (uniqueImported.length === 0) {
        throw new Error('No se importaron comandos: todos ya existian como favoritos duplicados.');
      }

      setFavoriteCommands((current) => [...uniqueImported, ...current]);
      const importedGet = uniqueImported.filter((entry) => entry.method === 'GET').length;
      const importedPost = uniqueImported.filter((entry) => entry.method === 'POST').length;
      setStatusMessage(`${uniqueImported.length} comando(s) favorito(s) importados (GET: ${importedGet}, POST: ${importedPost}). ${skippedDuplicates} duplicado(s) omitido(s).`);
    } catch (error) {
      setStatusMessage(error instanceof Error ? error.message : 'No se pudieron importar los comandos favoritos.');
    } finally {
      event.target.value = '';
    }
  }

  function applyFavoriteRequest(entry: FavoriteRequestEntry) {
    setAuthorizationScheme('NONE');
    setHeadersText(formatJson(entry.headers));
    setQueryText(formatJson(entry.query));
    setTimeoutMs(entry.timeoutMs);
    setAllowInsecureTls(entry.allowInsecureTls);
    setShowImportPanel(true);
    setShowPreviewPanel(true);
    setResults([]);
    setDispatchErrors([]);

    if (entry.method === 'GET') {
      setMethod('GET');
      setGetEndpointTuples([entry.url]);
      setSelectedGetEndpointIndex(0);
    } else {
      const newTupleId = createHistoryId();
      setMethod('POST');
      setBodyMode(entry.bodyMode);
      setPostEndpointTuples([toBaseUrl(entry.url)]);
      setPostEndpointTupleIds([newTupleId]);
      setEndpointRuntimeParamsByTupleId({
        [newTupleId]: {},
      });
      setSelectedPostEndpointIndex(0);
      setFocusedPostEndpointIndex(0);
      setEndpoint(toBaseUrl(entry.url));
      const restoredRow = {
        rowNumber: 1,
        cells: [typeof entry.body === 'string' ? entry.body : formatJson(entry.body ?? {})],
        fields: { col1: typeof entry.body === 'string' ? entry.body : formatJson(entry.body ?? {}) },
      } satisfies ImportedRow;
      setRows([restoredRow]);
      setSelectedRowIndex(0);
      setRawDelimiter('');
      setBodyTemplateText(entry.bodyMode === 'JSON' ? formatJson(entry.body ?? {}) : String(entry.body ?? ''));
      setEndpointRawBodiesByTupleId((prev) => ({
        ...prev,
        [newTupleId]: entry.bodyMode === 'RAW' ? String(entry.body ?? '') : '',
      }));
    }

    setActiveSection('composer');
    setStatusMessage(`Peticion favorita cargada: ${entry.name}`);
  }

  function openConfirmDialog(dialog: ConfirmDialogState, action: () => void) {
    if (dialog.sessionKey && skipConfirmSessionKeys.includes(dialog.sessionKey)) {
      action();
      return;
    }

    setSkipCurrentDialogForSession(dialog.sessionKey ? skipConfirmSessionKeys.includes(dialog.sessionKey) : false);
    pendingConfirmActionRef.current = action;
    setConfirmationInput('');
    setConfirmDialog(dialog);
  }

  function closeConfirmDialog() {
    pendingConfirmActionRef.current = null;
    setConfirmDialog(null);
    setSkipCurrentDialogForSession(false);
  }

  function confirmDialogAction() {
    if (confirmDialog?.requiredConfirmation && confirmationInput.trim().toUpperCase() !== confirmDialog.requiredConfirmation) {
      setStatusMessage(`Escribe ${confirmDialog.requiredConfirmation} para confirmar el lanzamiento.`);
      return;
    }

    const sessionKey = confirmDialog?.sessionKey;
    const shouldSkipAfterExecution = Boolean(sessionKey && skipCurrentDialogForSession && !skipConfirmSessionKeys.includes(sessionKey));
    const action = pendingConfirmActionRef.current;
    closeConfirmDialog();
    action?.();
    if (shouldSkipAfterExecution && sessionKey) {
      setSkipConfirmSessionKeys((current) => current.includes(sessionKey) ? current : [...current, sessionKey]);
    }
  }

  function appendHistoryEntry(entry: RequestHistoryEntry) {
    setRequestHistory((current) => [entry, ...current].slice(0, MAX_REQUEST_HISTORY_ENTRIES));
  }

  function captureScriptVisualization(row: ImportedRow | undefined, requestPreview: RequestPreview, response: DispatchResult | Omit<DispatchResult, 'rowNumber' | 'row' | 'requestPreview'>) {
    const resultLike = {
      ...response,
      rowNumber: row?.rowNumber ?? 1,
      row: row ?? { rowNumber: 1, cells: [], fields: {} },
      requestPreview,
    } as DispatchResult;

    const associatedCommand = resolveFavoriteCommandForResult(resultLike);
    const script = associatedCommand?.postResponseScript?.trim();
    if (!associatedCommand || !script) {
      return null;
    }

    const execution = executePostResponseScript(script, buildPostResponseContext(resultLike));
    if (execution.error || isEmptyScriptOutput(execution.output)) {
      return null;
    }

    // Keep history within localStorage limits; skip oversized visualizations.
    try {
      if ((JSON.stringify(execution.output)?.length ?? 0) > MAX_HISTORY_SCRIPT_OUTPUT_SIZE) {
        return null;
      }
    } catch {
      return null;
    }

    return {
      scriptOutput: execution.output,
      scriptCommandId: associatedCommand.id,
      scriptCommandLabel: associatedCommand.command,
    };
  }

  function registerHistoryEntry(row: ImportedRow | undefined, requestPreview: RequestPreview, response: DispatchResult | Omit<DispatchResult, 'rowNumber' | 'row' | 'requestPreview'>) {
    const scriptVisualization = captureScriptVisualization(row, requestPreview, response);

    appendHistoryEntry({
      id: createHistoryId(),
      name: deriveRequestName(requestPreview.method, requestPreview.url),
      origin: 'runtime',
      sentAt: new Date().toISOString(),
      method: requestPreview.method,
      url: requestPreview.url,
      headers: requestPreview.headers,
      query: requestPreview.query,
      restParameters: Object.fromEntries(Object.entries(requestPreview.restParameters ?? {}).map(([name, value]) => [name, [value]])),
      bodyMode: requestPreview.bodyMode,
      body: requestPreview.body,
      row,
      ok: response.ok,
      status: response.status,
      statusText: response.statusText,
      durationMs: response.durationMs,
      finalUrl: response.finalUrl,
      responseBody: response.responseBody,
      responseHeaders: response.responseHeaders,
      errorDetail: response.errorDetail,
      ...(scriptVisualization ?? {}),
    });
  }

  function registerBatchHistoryEntry(
    batchMethod: HttpMethod,
    endpoints: string[],
    entries: DispatchResult[],
    source: { fileName?: string; sourceColumns?: string[]; hasHeaderRow?: boolean },
  ) {
    if (entries.length === 0) {
      return;
    }

    const successCount = entries.filter((entry) => entry.ok).length;
    const errorCount = entries.length - successCount;
    const allRequests: BatchRequestEntry[] = entries.map((entry) => ({
      rowNumber: entry.row.rowNumber,
      receivedAt: entry.receivedAt,
      fields: entry.row.fields,
      endpoint: entry.requestPreview.url || entry.finalUrl,
      endpointKey: entry.requestPreview.endpointKey,
      ok: entry.ok,
      status: entry.status,
      statusText: entry.statusText,
      errorDetail: entry.errorDetail,
      durationMs: entry.durationMs,
      responseBody: entry.responseBody,
      responseHeaders: entry.responseHeaders,
    }));

    const uniqueEndpoints = Array.from(new Set(endpoints));
    const primaryEndpoint = uniqueEndpoints[0] ?? '';
    const totalDurationMs = entries.reduce((sum, entry) => sum + (entry.durationMs ?? 0), 0);
    const restParameterValues = new Map<string, Set<string>>();
    const endpointConfigurations = new Map<string, BatchEndpointConfiguration>();
    entries.forEach((entry) => {
      const preview = entry.requestPreview;
      const endpointKey = preview.endpointKey ?? preview.endpointTemplate ?? preview.url;
      if (!endpointConfigurations.has(endpointKey)) {
        endpointConfigurations.set(endpointKey, {
          key: endpointKey,
          endpoint: preview.url,
          endpointTemplate: preview.endpointTemplate ?? preview.url,
          runtimeParams: preview.endpointRuntimeParams ?? {},
          headersTemplate: preview.headersTemplate ?? preview.headers,
          queryTemplate: preview.queryTemplate ?? preview.query,
          bodyMode: preview.bodyMode,
          bodyTemplate: preview.bodyTemplate,
        });
      }
      Object.entries(entry.requestPreview.restParameters ?? {}).forEach(([name, value]) => {
        const values = restParameterValues.get(name) ?? new Set<string>();
        values.add(value);
        restParameterValues.set(name, values);
      });
    });

    // Keep history within localStorage limits: prefer storing every processed row so both the
    // source file and the full result set stay available; fall back to failed-only, then to none.
    let requests = allRequests;
    let requestsComplete = true;
    let truncated = false;

    try {
      if ((JSON.stringify(allRequests)?.length ?? 0) > MAX_BATCH_SUMMARY_SIZE) {
        const failedOnly = allRequests.filter((request) => !request.ok);
        const failedOnlySize = (() => {
          try {
            return JSON.stringify(failedOnly)?.length ?? 0;
          } catch {
            return MAX_BATCH_SUMMARY_SIZE + 1;
          }
        })();

        requests = failedOnlySize > MAX_BATCH_SUMMARY_SIZE ? [] : failedOnly;
        requestsComplete = false;
        truncated = true;
      }
    } catch {
      requests = [];
      requestsComplete = false;
      truncated = true;
    }

    const batchSummary: BatchHistorySummary = {
      totalRequests: entries.length,
      successCount,
      errorCount,
      endpoints: uniqueEndpoints,
      endpointConfigurations: [...endpointConfigurations.values()],
      restParameters: Object.fromEntries([...restParameterValues].map(([name, values]) => [name, [...values]])),
      sourceFileName: source.fileName || undefined,
      sourceColumns: source.sourceColumns && source.sourceColumns.length > 0 ? source.sourceColumns : undefined,
      sourceHasHeaderRow: source.hasHeaderRow ?? false,
      requests,
      requestsComplete,
      truncated,
    };

    appendHistoryEntry({
      id: createHistoryId(),
      name: `${batchMethod} lote: ${entries.length} solicitud(es) (${uniqueEndpoints.length} endpoint(s))`,
      origin: 'runtime',
      sentAt: new Date().toISOString(),
      method: batchMethod,
      url: primaryEndpoint,
      headers: {},
      query: {},
      bodyMode: 'RAW',
      ok: errorCount === 0,
      durationMs: totalDurationMs,
      finalUrl: primaryEndpoint,
      errorDetail: errorCount > 0 ? `${errorCount} solicitud(es) con error de ${entries.length}.` : null,
      batchSummary,
    });
  }

  function applyHistoryEntry(entry: RequestHistoryEntry) {
    // Detect if the restored headers contain an Authorization header with secret references
    // This indicates Basic auth was used, but the actual values are in the secretKeyStore
    let detectedAuthScheme: AuthorizationScheme = 'NONE';
    
    if (entry.headers && typeof entry.headers === 'object' && 'Authorization' in entry.headers) {
      const authHeader = entry.headers.Authorization;
      // Check for either format:
      // - Template placeholders: "{{basic-auth:...}}"
      // - Masked format: "Basic [secret:...]" (used when saved from preview)
      if (typeof authHeader === 'string' && 
          (authHeader.includes('basic-auth:') || authHeader.includes('Basic [secret:'))) {
        detectedAuthScheme = 'BASIC';
        // Important: Remove the Authorization header from the headers text
        // The actual token will be generated from the current secretKeyStore values
        // This prevents accidental exposure of the masked format
        const cleanedHeaders = { ...entry.headers };
        delete cleanedHeaders.Authorization;
        setHeadersText(formatJson(cleanedHeaders));
      } else {
        setHeadersText(formatJson(entry.headers));
      }
    } else {
      setHeadersText(formatJson(entry.headers));
    }
    
    setAuthorizationScheme(detectedAuthScheme);
    setQueryText(formatJson(entry.query));
    setDispatchErrors([]);
    setResults([]);
    setShowImportPanel(true);
    setShowPreviewPanel(true);

    if (entry.method === 'GET') {
      setMethod('GET');
      setGetEndpointTuples([entry.url]);
      setSelectedGetEndpointIndex(0);
      setStatusMessage(`Solicitud GET cargada desde historial: ${entry.name}.`);
      setActiveSection('composer');
      return;
    }

    const restoredRow = entry.row ?? {
      rowNumber: 1,
      cells: [typeof entry.body === 'string' ? entry.body : formatJson(entry.body ?? {})],
      fields: {
        col1: typeof entry.body === 'string' ? entry.body : formatJson(entry.body ?? {}),
      },
    };

    const newTupleId = createHistoryId();
    setMethod('POST');
    setBodyMode(entry.bodyMode);
    setPostEndpointTuples([toBaseUrl(entry.url)]);
    setPostEndpointTupleIds([newTupleId]);
    setEndpointRuntimeParamsByTupleId({
      [newTupleId]: {},
    });
    setSelectedPostEndpointIndex(0);
    setFocusedPostEndpointIndex(0);
    setEndpoint(toBaseUrl(entry.url));
    setRows([restoredRow]);
    setSelectedRowIndex(0);
    setFileName(`historial-${entry.id}.json`);
    setRawDelimiter('');

    if (entry.bodyMode === 'JSON') {
      setBodyTemplateText(formatJson(entry.body ?? {}));
    } else {
      const rawBody = typeof entry.body === 'string' ? entry.body : formatJson(entry.body ?? {});
      setBodyTemplateText(rawBody);
      setEndpointRawBodiesByTupleId((prev) => ({
        ...prev,
        [newTupleId]: rawBody,
      }));
    }

    setStatusMessage(`Solicitud POST cargada desde historial: ${entry.name}.`);
    setActiveSection('composer');
  }

  function getBatchEndpointConfigurations(entry: RequestHistoryEntry): BatchEndpointConfiguration[] {
    const summary = entry.batchSummary;
    if (!summary) {
      return [];
    }
    if (summary.endpointConfigurations && summary.endpointConfigurations.length > 0) {
      return summary.endpointConfigurations;
    }

    return summary.endpoints.map((endpoint, index) => {
      const request = summary.requests.find((item) => item.endpointTemplate === endpoint || item.endpoint === endpoint);
      const key = request?.endpointKey ?? `legacy-${index}-${endpoint}`;
      return {
        key,
        endpoint: request?.endpoint ?? endpoint,
        endpointTemplate: request?.endpointTemplate ?? endpoint,
        runtimeParams: request?.restParameters ?? {},
        headersTemplate: request?.headers ?? {},
        queryTemplate: request?.query ?? {},
        bodyMode: request?.bodyMode ?? entry.bodyMode,
        bodyTemplate: request?.body,
      };
    });
  }

  function applyBatchHistorySelection(entry: RequestHistoryEntry) {
    const summary = entry.batchSummary;
    if (!summary || !summary.requestsComplete) {
      setStatusMessage('No se puede restaurar la selección: el historial no conserva todas las filas procesadas.');
      return;
    }

    const configurations = getBatchEndpointConfigurations(entry);
    if (!summary.endpointConfigurations?.length && configurations.length > 1) {
      setStatusMessage('Este historial antiguo no conserva la relación entre endpoints y filas; no se puede restaurar una selección parcial.');
      return;
    }
    const selectedKeys = new Set(historyBatchEndpointSelectionByEntryId[entry.id] ?? configurations.map((configuration) => configuration.key));
    const selectedConfigurations = configurations.filter((configuration) => selectedKeys.has(configuration.key));
    if (selectedConfigurations.length === 0) {
      setStatusMessage('Selecciona al menos un endpoint para cargarlo en inicio.');
      return;
    }

    const selectedRequests = summary.requests.filter((request) => (
      selectedConfigurations.some((configuration) => request.endpointKey
        ? request.endpointKey === configuration.key
        : (request.endpointTemplate ?? request.endpoint) === configuration.endpointTemplate)
    ));
    const isPostBatch = entry.method !== 'GET';
    const restoredRows = isPostBatch
      ? [...new Map(selectedRequests.map((request) => [request.rowNumber, request])).values()]
        .sort((left, right) => left.rowNumber - right.rowNumber)
        .map((request) => ({
          rowNumber: request.rowNumber,
          cells: (summary.sourceColumns?.length ? summary.sourceColumns : Object.keys(request.fields))
            .map((column) => request.fields[column] ?? ''),
          fields: request.fields,
        }))
      : [];
    const tupleIds = selectedConfigurations.map(() => createHistoryId());
    const runtimeParamsByTupleId = Object.fromEntries(selectedConfigurations.map((configuration, index) => [
      tupleIds[index], configuration.runtimeParams,
    ]));
    const primaryConfiguration = selectedConfigurations[0];

    setMethod(entry.method);
    setHeadersText(formatJson(primaryConfiguration.headersTemplate));
    setQueryText(formatJson(primaryConfiguration.queryTemplate));
    setAuthorizationScheme('NONE');
    setDispatchErrors([]);
    setResults([]);
    setShowImportPanel(true);
    setShowPreviewPanel(true);
    setEndpointRuntimeParamsByTupleId(runtimeParamsByTupleId);
    setPathParamValues({});

    if (entry.method === 'GET') {
      setGetEndpointTuples(selectedConfigurations.map((configuration) => configuration.endpointTemplate));
      setGetEndpointTupleIds(tupleIds);
      setSelectedGetEndpointIndex(0);
    } else {
      setBodyMode(primaryConfiguration.bodyMode);
      setEndpoint(primaryConfiguration.endpointTemplate);
      setPostEndpointTuples(selectedConfigurations.map((configuration) => configuration.endpointTemplate));
      setPostEndpointTupleIds(tupleIds);
      setSelectedPostEndpointIndex(0);
      setFocusedPostEndpointIndex(0);
      setEndpointRawBodiesByTupleId(Object.fromEntries(selectedConfigurations.map((configuration, index) => [
        tupleIds[index], typeof configuration.bodyTemplate === 'string' ? configuration.bodyTemplate : '',
      ])));
      if (primaryConfiguration.bodyMode === 'JSON') {
        setBodyTemplateText(formatJson(primaryConfiguration.bodyTemplate ?? {}));
      } else {
        setBodyTemplateText(typeof primaryConfiguration.bodyTemplate === 'string' ? primaryConfiguration.bodyTemplate : '');
      }
      setRows(restoredRows);
      setSelectedRowIndex(0);
      setFileName(summary.sourceFileName ?? '');
      setFirstRowAsHeaders(summary.sourceHasHeaderRow ?? false);
      setRawDelimiter('');
    }

    setActiveSection('composer');
    setStatusMessage(`Se cargaron ${selectedConfigurations.length} endpoint(s) desde el historial${restoredRows.length > 0 ? ` con ${restoredRows.length} fila(s)` : ''}.`);
  }

  function removeHistoryEntry(id: string) {
    setRequestHistory((current) => current.filter((entry) => entry.id !== id));
  }

  function clearHistory() {
    setRequestHistory([]);
    setStatusMessage('Historial de solicitudes vaciado.');
  }

  function downloadBatchFailedRowsCsv(entry: RequestHistoryEntry) {
    const summary = entry.batchSummary;
    const failedRequests = summary?.requests.filter((request) => !request.ok) ?? [];
    if (!summary || failedRequests.length === 0) {
      setStatusMessage(t('No hay filas con error para descargar.'));
      return;
    }

    const baseColumns = summary.sourceColumns && summary.sourceColumns.length > 0
      ? summary.sourceColumns
      : Array.from(new Set(failedRequests.flatMap((request) => Object.keys(request.fields))));

    const csvContent = buildFailedRowsCsv(baseColumns, summary.sourceHasHeaderRow ?? false, failedRequests);
    const baseName = (summary.sourceFileName || 'lote').replace(/\.[^./\\]+$/, '');
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');

    triggerTextDownload(csvContent, `${baseName}-errores-${stamp}.csv`, 'text/csv');
    setStatusMessage(`${failedRequests.length} fila(s) con error exportadas a CSV.`);
  }

  function downloadBatchSourceFile(entry: RequestHistoryEntry) {
    const summary = entry.batchSummary;
    if (!summary || !summary.requestsComplete || summary.requests.length === 0) {
      setStatusMessage(t('El archivo origen ya no está disponible para descargar.'));
      return;
    }

    const baseColumns = summary.sourceColumns && summary.sourceColumns.length > 0
      ? summary.sourceColumns
      : Array.from(new Set(summary.requests.flatMap((request) => Object.keys(request.fields))));

    const csvContent = buildSourceFileCsv(baseColumns, summary.sourceHasHeaderRow ?? false, summary.requests);
    const baseName = (summary.sourceFileName || 'lote').replace(/\.[^./\\]+$/, '');

    triggerTextDownload(csvContent, `${baseName}-historial.csv`, 'text/csv');
    setStatusMessage(t('Archivo origen exportado a CSV.'));
  }

  function renderHistoryRestParameters(parameters?: Record<string, string[]>) {
    const entries = Object.entries(parameters ?? {}).filter(([, values]) => values.length > 0);
    if (entries.length === 0) {
      return null;
    }

    const renderEntries = (items: Array<[string, string[]]>) => items.map(([name, values]) => (
      <span className="history-rest-parameter" key={`${name}-${values.join('|')}`}>
        <code>{`{{${name}}}`}</code><span>=</span><strong>{values.join(', ')}</strong>
      </span>
    ));

    return (
      <div className="history-rest-parameters">
        <span className="history-rest-parameters-label">{t('Parámetros REST')}</span>
        <div className="history-rest-parameters-values">
          {renderEntries(entries.slice(0, 5))}
          {entries.length > 5 ? (
            <details className="history-rest-parameters-more">
              <summary>{`${t('Ver restantes')} (${entries.length - 5})`}</summary>
              <div>{renderEntries(entries.slice(5))}</div>
            </details>
          ) : null}
        </div>
      </div>
    );
  }

  function renderBatchEndpointSelector(entry: RequestHistoryEntry) {
    const summary = entry.batchSummary;
    if (!summary) {
      return null;
    }

    const configurations = getBatchEndpointConfigurations(entry);
    const selectedKeys = historyBatchEndpointSelectionByEntryId[entry.id] ?? configurations.map((configuration) => configuration.key);
    const hasEndpointMapping = Boolean(summary.endpointConfigurations?.length) || configurations.length <= 1;
    const canRestore = summary.requestsComplete && configurations.length > 0 && hasEndpointMapping;

    return (
      <details className="history-batch-load-selector">
        <summary>{t('Seleccionar endpoints para cargar')}</summary>
        <div className="history-batch-load-options">
          {configurations.map((configuration) => (
            <label className="history-batch-load-option" key={configuration.key}>
              <input
                type="checkbox"
                checked={selectedKeys.includes(configuration.key)}
                onChange={(event) => setHistoryBatchEndpointSelectionByEntryId((current) => {
                  const selected = current[entry.id] ?? configurations.map((item) => item.key);
                  return {
                    ...current,
                    [entry.id]: event.target.checked
                      ? [...new Set([...selected, configuration.key])]
                      : selected.filter((key) => key !== configuration.key),
                  };
                })}
              />
              <span>{configuration.endpointTemplate}</span>
            </label>
          ))}
          {!summary.requestsComplete ? (
            <p className="muted-small">{t('No se puede cargar: el historial no conserva todas las filas.')}</p>
          ) : null}
          {!hasEndpointMapping ? (
            <p className="muted-small">{t('Este historial antiguo no conserva la relación entre endpoints y filas.')}</p>
          ) : null}
          <button
            type="button"
            className="secondary-button"
            disabled={!canRestore || selectedKeys.length === 0}
            onClick={() => applyBatchHistorySelection(entry)}
          >
            {t('Cargar selección en inicio')}
          </button>
        </div>
      </details>
    );
  }

  function renderBatchRequestsExplorer(entry: RequestHistoryEntry) {
    const summary = entry.batchSummary;
    if (!summary || summary.requests.length === 0) {
      return (
        <p className="muted-small">{t('El detalle de filas procesadas no está disponible para este lote.')}</p>
      );
    }

    const hasSuccessfulBatchRequest = summary.successCount > 0;
    const searchValue = historyBatchSearchByEntryId[entry.id] ?? '';
    const normalizedSearch = searchValue.trim().toLowerCase();
    const columns = summary.sourceColumns && summary.sourceColumns.length > 0
      ? summary.sourceColumns
      : Array.from(new Set(summary.requests.flatMap((request) => Object.keys(request.fields))));

    const filteredRequests = normalizedSearch
      ? summary.requests.filter((request) => {
          const haystack = [
            ...columns.map((column) => request.fields[column] ?? ''),
            request.endpoint,
            request.status !== undefined ? String(request.status) : '',
            request.statusText ?? '',
            request.errorDetail ?? '',
            request.ok ? 'OK' : 'ERROR',
          ].join(' ').toLowerCase();
          return haystack.includes(normalizedSearch);
        })
      : summary.requests;

    const selectedRowNumber = historyBatchSelectedRowByEntryId[entry.id];
    const selectedRequest = selectedRowNumber !== undefined
      ? summary.requests.find((request) => request.rowNumber === selectedRowNumber)
      : undefined;
    const selectedResult = selectedRequest ? {
      method: entry.method,
      status: selectedRequest.status ?? 0,
      statusText: selectedRequest.statusText ?? '',
      durationMs: selectedRequest.durationMs ?? 0,
      finalUrl: selectedRequest.endpoint,
      responseBody: selectedRequest.responseBody,
      responseHeaders: selectedRequest.responseHeaders ?? {},
      errorDetail: selectedRequest.errorDetail ?? null,
      ok: selectedRequest.ok,
      rowNumber: selectedRequest.rowNumber,
      row: {
        rowNumber: selectedRequest.rowNumber,
        cells: Object.values(selectedRequest.fields),
        fields: selectedRequest.fields,
      },
      requestPreview: {
        method: entry.method,
        url: selectedRequest.endpoint,
        headers: {},
        query: {},
        bodyMode: 'RAW' as const,
      },
    } satisfies DispatchResult : null;
    const associatedCommand = selectedResult ? resolveFavoriteCommandForResult(selectedResult) : null;
    const postResponseExecution = selectedResult && associatedCommand?.postResponseScript?.trim()
      ? executePostResponseScript(associatedCommand.postResponseScript, buildPostResponseContext(selectedResult))
      : null;

    return (
      <div className="history-batch-explorer">
        <div className="history-batch-search-row">
          <input
            type="text"
            className="history-batch-search-input"
            placeholder={t('Buscar en los resultados del lote...')}
            value={searchValue}
            onChange={(event) => setHistoryBatchSearchByEntryId((current) => ({ ...current, [entry.id]: event.target.value }))}
          />
          <span className="muted-small">{`${filteredRequests.length} / ${summary.requests.length}`}</span>
        </div>
        {!summary.requestsComplete ? (
          <p className="muted-small">{t('Solo se conservan las filas con error porque el lote completo superaba el tamaño máximo de historial.')}</p>
        ) : null}
        <div className="post-response-table-wrap">
          <table className="post-response-table">
            <thead>
              <tr>
                <th>#</th>
                <th>FECHA</th>
                {columns.map((column) => (
                  <th key={`batch-col-${entry.id}-${column}`}>{column}</th>
                ))}
                <th>Endpoint</th>
                <th>{t('Estado')}</th>
                <th>{t('Detalle')}</th>
                <th>Response</th>
              </tr>
            </thead>
            <tbody>
              {filteredRequests.length === 0 ? (
                <tr>
                  <td colSpan={columns.length + 6}>{t('No hay filas que coincidan con la búsqueda.')}</td>
                </tr>
              ) : (
                filteredRequests.map((request, index) => (
                  <tr
                    key={`batch-row-${entry.id}-${request.rowNumber}-${index}`}
                    className={request.ok ? undefined : 'history-batch-row-error'}
                    data-history-batch-row-key={`${entry.id}-${request.rowNumber}`}
                  >
                    <td>{request.rowNumber}</td>
                    <td>{request.receivedAt ? formatHistoryDate(request.receivedAt) : '-'}</td>
                    {columns.map((column) => (
                      <td key={`batch-cell-${entry.id}-${request.rowNumber}-${column}`}>{request.fields[column] ?? ''}</td>
                    ))}
                    <td title={request.endpoint}>{request.endpoint}</td>
                    <td>{request.ok ? 'OK' : (request.status ? `${request.status} ${request.statusText ?? ''}` : t('Error'))}</td>
                    <td className="history-batch-detail-cell">
                      <span>{request.errorDetail ?? ''}</span>
                      {!request.ok
                        && hasSuccessfulBatchRequest
                        && /timeout|timed out|time out/i.test(`${request.errorDetail ?? ''} ${request.statusText ?? ''}`) ? (
                          <span
                            className="history-batch-timeout-warning"
                            role="img"
                            aria-label={t('Aunque no se ha recibido respuesta del endpoint comprueba que se haya procesado correctamente antes de volver a enviar la solicitud')}
                            title={t('Aunque no se ha recibido respuesta del endpoint comprueba que se haya procesado correctamente antes de volver a enviar la solicitud')}
                          >
                            ⚠
                          </span>
                        ) : null}
                    </td>
                    <td>
                      {request.responseBody !== undefined ? (
                        <button
                          type="button"
                          className="ghost-button history-batch-view-response-button"
                          onClick={() => setHistoryBatchSelectedRowByEntryId((current) => ({
                            ...current,
                            [entry.id]: current[entry.id] === request.rowNumber ? -1 : request.rowNumber,
                          }))}
                        >
                          {selectedRowNumber === request.rowNumber ? t('Ocultar') : t('Ver respuesta')}
                        </button>
                      ) : (
                        <span className="muted-small">{t('No disponible')}</span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        {selectedRequest && selectedResult ? (
          <details
            className="history-batch-response-panel"
            open
            onToggle={(event) => {
              if (!event.currentTarget.open) {
                setHistoryBatchSelectedRowByEntryId((current) => ({ ...current, [entry.id]: -1 }));
                requestAnimationFrame(() => {
                  document
                    .querySelector(`[data-history-batch-row-key="${entry.id}-${selectedRequest.rowNumber}"]`)
                    ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                });
              }
            }}
            onContextMenu={openResultDetailsContextMenu}
          >
            <summary className="history-batch-response-header">
              <strong>{`${t('Respuesta')} - ${t('Fila')} ${selectedRequest.rowNumber}`}</strong>
            </summary>
            {associatedCommand ? (
              <div className="post-response-script-panel">
                <div className="post-response-script-header">
                  <strong>Post-respuesta ({associatedCommand.command})</strong>
                </div>
                {postResponseExecution ? (
                  postResponseExecution.error ? (
                    <p className="result-error-hint">Script error: {postResponseExecution.error}</p>
                  ) : (
                    renderPostResponseOutput(postResponseExecution.output, associatedCommand.id)
                  )
                ) : (
                  <p className="muted-small">Este comando no tiene script post-respuesta.</p>
                )}
              </div>
            ) : null}
            <div className="result-detail-grid">
              <div>
                <h3>Endpoint</h3>
                <pre>{selectedRequest.endpoint}</pre>
              </div>
              <div>
                <h3>Response</h3>
                <pre>
                  {formatJson({
                    status: selectedRequest.status,
                    statusText: selectedRequest.statusText,
                    headers: selectedRequest.responseHeaders ?? {},
                    body: selectedRequest.responseBody,
                    errorDetail: selectedRequest.errorDetail ?? null,
                  })}
                </pre>
              </div>
            </div>
          </details>
        ) : null}
      </div>
    );
  }

  function exportHistory() {
    if (requestHistory.length === 0) {
      setStatusMessage('No hay solicitudes en el historial para exportar.');
      return;
    }

    const collection = toPostmanCollection(sortHistoryEntries(requestHistory));
    const blob = new Blob([JSON.stringify(collection, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');

    link.href = url;
    link.download = `postais-history-${stamp}.postman_collection.json`;
    link.click();
    URL.revokeObjectURL(url);
    setStatusMessage(`${requestHistory.length} solicitud(es) exportadas a JSON.`);
  }

  async function importHistoryCollection(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];

    if (!file) {
      return;
    }

    try {
      const content = await file.text();
      const parsed = JSON.parse(content) as PostmanCollectionDefinition;
      const importedEntries = fromPostmanCollection(parsed);

      if (importedEntries.length === 0) {
        throw new Error('El JSON no contiene solicitudes REST importables.');
      }

      setRequestHistory((current) => [...importedEntries, ...current].slice(0, MAX_REQUEST_HISTORY_ENTRIES));
      setActiveSection('history');
      setStatusMessage(`${importedEntries.length} solicitud(es) importadas desde ${file.name}.`);
    } catch (error) {
      setStatusMessage(error instanceof Error ? error.message : 'No se pudo importar el JSON de solicitudes.');
    } finally {
      event.target.value = '';
    }
  }

  function buildAuthorizationHeaderValue(mode: TemplateMode): string | null {
    if (authorizationScheme !== 'BASIC') {
      return null;
    }

    const usernameKey = basicAuthUsernameSecretKey.trim();
    const passwordKey = basicAuthPasswordSecretKey.trim();

    if (!usernameKey || !passwordKey) {
      return null;
    }

    if (mode === 'mask-secrets') {
      return `Basic [secret:${usernameKey}]:[secret:${passwordKey}]`;
    }

    return `{{basic-auth:${usernameKey}:${passwordKey}}}`;
  }

  function applyAuthorizationToHeaders(headers: Record<string, string>, mode: TemplateMode): Record<string, string> {
    const authorizationHeader = buildAuthorizationHeaderValue(mode);

    if (!authorizationHeader) {
      return headers;
    }

    return {
      ...headers,
      Authorization: authorizationHeader,
    };
  }

  function scrollToResultsPanel() {
    resultsPanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function resolveEndpointWithPathParams(rawEndpoint: string, tupleId?: string): string {
    const normalizedTupleId = (tupleId ?? '').trim();
    const tupleScopedParams = normalizedTupleId ? endpointRuntimeParamsByTupleId[normalizedTupleId] : undefined;
    const params = tupleScopedParams ?? pathParamValues[rawEndpoint] ?? {};
    const withPathParams = applyPathParams(rawEndpoint, params);
    return applyEndpointTemplateParams(withPathParams, params);
  }

  function createRequestPreview(row: ImportedRow, endpointOverride?: string, tupleId?: string): RequestPreview {
    const parsedHeaders = method === 'GET' ? {} : parseJsonInput(headersText, 'Las cabeceras');
    const parsedQuery = method === 'GET' ? {} : parseJsonInput(queryText, 'Los query params');
    const parsedBody = method !== 'GET' && bodyMode === 'JSON' ? parseJsonInput(bodyTemplateText, 'El body') : undefined;
    const rawEndpoint = endpointOverride ?? (composedEndpoint || endpoint);
    const endpointParams = (tupleId ? endpointRuntimeParamsByTupleId[tupleId] : undefined)
      ?? pathParamValues[rawEndpoint]
      ?? {};
    const endpointSource = resolveEndpointWithPathParams(rawEndpoint, tupleId);
    const finalUrl = new URL(applyStringTemplate(endpointSource, row.fields, 'mask-secrets'));
    const query = normalizeStringMap(applyValueTemplate(parsedQuery, row.fields, 'mask-secrets'), 'Los query params');

    Object.entries(query).forEach(([key, value]) => {
      finalUrl.searchParams.set(key, value);
    });

    const headers = applyAuthorizationToHeaders(
      normalizeStringMap(applyValueTemplate(parsedHeaders, row.fields, 'mask-secrets'), 'Las cabeceras'),
      'mask-secrets',
    );
    const resolvedRaw = tupleId !== undefined
      ? resolveRawBodyForPostTuple(tupleId)
      : resolveRawBodyForEndpoint(endpointOverride ?? (composedEndpoint || endpoint));
    const resolvedRawBody = resolvedRaw !== ''
      ? applyStringTemplate(resolvedRaw, row.fields, 'mask-secrets')
      : buildRawBody(row.cells, rawDelimiter);

    return {
      method,
      url: finalUrl.toString(),
      endpointTemplate: rawEndpoint,
      endpointKey: tupleId ?? rawEndpoint,
      endpointRuntimeParams: Object.fromEntries(extractEndpointRuntimeParams(rawEndpoint).map(({ name }) => [name, endpointParams[name] ?? ''])),
      headers,
      query,
      headersTemplate: isRecord(parsedHeaders) ? parsedHeaders : {},
      queryTemplate: isRecord(parsedQuery) ? parsedQuery : {},
      restParameters: Object.fromEntries(extractEndpointRuntimeParams(rawEndpoint).map(({ name }) => [
        name,
        endpointParams[name] ?? row.fields[name] ?? '',
      ])),
      bodyMode,
      bodyTemplate: method === 'GET'
        ? undefined
        : bodyMode === 'RAW'
          ? resolvedRaw
          : parsedBody,
      body:
        method === 'GET'
          ? undefined
          : bodyMode === 'RAW'
            ? resolvedRawBody
            : parsedBody === undefined
              ? undefined
              : applyValueTemplate(parsedBody, row.fields, 'mask-secrets'),
    };
  }

  function buildPayload(row: ImportedRow, endpointOverride?: string, tupleId?: string): PostRequestPayload {
    const parsedHeaders = method === 'GET' ? {} : parseJsonInput(headersText, 'Las cabeceras');
    const parsedQuery = method === 'GET' ? {} : parseJsonInput(queryText, 'Los query params');
    const parsedBody = method !== 'GET' && bodyMode === 'JSON' ? parseJsonInput(bodyTemplateText, 'El body') : undefined;
    const endpointSource = resolveEndpointWithPathParams(endpointOverride ?? (composedEndpoint || endpoint), tupleId);
    const finalUrl = new URL(applyStringTemplate(endpointSource, row.fields, 'keep-secret-placeholders'));

    const headers = applyAuthorizationToHeaders(
      normalizeStringMap(applyValueTemplate(parsedHeaders, row.fields, 'keep-secret-placeholders'), 'Las cabeceras'),
      'keep-secret-placeholders',
    );
    const resolvedRaw = tupleId !== undefined
      ? resolveRawBodyForPostTuple(tupleId)
      : resolveRawBodyForEndpoint(endpointOverride ?? (composedEndpoint || endpoint));
    const resolvedRawBody = resolvedRaw !== ''
      ? applyStringTemplate(resolvedRaw, row.fields, 'keep-secret-placeholders')
      : buildRawBody(row.cells, rawDelimiter);

    return {
      method,
      url: finalUrl.toString(),
      headers,
      query: normalizeStringMap(applyValueTemplate(parsedQuery, row.fields, 'keep-secret-placeholders'), 'Los query params'),
      bodyMode,
      body:
        method === 'GET'
          ? undefined
          : bodyMode === 'RAW'
            ? resolvedRawBody
            : parsedBody === undefined
              ? undefined
              : applyValueTemplate(parsedBody, row.fields, 'keep-secret-placeholders'),
      timeoutMs,
      allowInsecureTls,
    };
  }

  const previewState = useMemo(() => {
    if (!previewRow) {
      return { payload: null, error: null };
    }

    try {
      return { payload: createRequestPreview(previewRow), error: null };
    } catch (error) {
      return {
        payload: null,
        error: error instanceof Error ? error.message : 'No se pudo generar la vista previa.',
      };
    }
  }, [bodyMode, bodyTemplateText, composedEndpoint, endpoint, headersText, method, previewRow, queryText, rawBodyText, rawDelimiter]);

  const groupedGetResults = useMemo(() => {
    if (method !== 'GET') {
      return [] as Array<{ endpoint: string; items: DispatchResult[] }>;
    }

    const groups = new Map<string, DispatchResult[]>();
    results.forEach((result) => {
      const key = result.requestPreview.url;
      const current = groups.get(key) ?? [];
      current.push(result);
      groups.set(key, current);
    });

    return [...groups.entries()].map(([endpointValue, items]) => ({
      endpoint: endpointValue,
      items,
    }));
  }, [method, results]);

  function renderResultVisualSummary(result: DispatchResult) {
    const bodyPairs = extractVisualPairs(result.responseBody);
    const headerPairs = Object.entries(result.responseHeaders)
      .slice(0, 6)
      .map(([key, value]) => ({ key, value: String(value) }));

    return (
      <div className="result-visual">
        <div className="result-kpis">
          <div className="result-kpi">
            <span>Estado</span>
            <strong>{result.ok ? 'OK' : 'ERROR'}</strong>
          </div>
          <div className="result-kpi">
            <span>HTTP</span>
            <strong>
              {result.status} {result.statusText}
            </strong>
          </div>
          <div className="result-kpi">
            <span>Tiempo</span>
            <strong>{result.durationMs} ms</strong>
          </div>
          <div className="result-kpi result-kpi-wide">
            <span>Endpoint final</span>
            <strong>{result.finalUrl}</strong>
          </div>
        </div>

        {result.errorDetail ? <p className="result-error-hint">Detalle: {result.errorDetail}</p> : null}

        <div className="result-visual-grid">
          <div className="result-visual-card">
            <h3>Campos clave del body</h3>
            {bodyPairs.length > 0 ? (
              <div className="result-mini-table">
                {bodyPairs.map((pair) => (
                  <div key={`body-pair-${pair.key}`} className="result-mini-row">
                    <span>{pair.key}</span>
                    <strong>{pair.value}</strong>
                  </div>
                ))}
              </div>
            ) : (
              <p className="muted">Body no estructurado o vacio.</p>
            )}
          </div>

          <div className="result-visual-card">
            <h3>Headers de respuesta</h3>
            {headerPairs.length > 0 ? (
              <div className="result-mini-table">
                {headerPairs.map((pair) => (
                  <div key={`header-pair-${pair.key}`} className="result-mini-row">
                    <span>{pair.key}</span>
                    <strong>{pair.value}</strong>
                  </div>
                ))}
              </div>
            ) : (
              <p className="muted">Sin headers disponibles.</p>
            )}
          </div>
        </div>
      </div>
    );
  }

  function renderPostResponseOutput(output: unknown, scriptStorageKey?: string) {
    if (isRecord(output) && Array.isArray(output.rows)) {
      const rows = output.rows as Array<Record<string, unknown>>;
      const columns = isScriptTableOutput(output)
        ? output.columns
        : rows.length > 0
          ? Object.keys(rows[0])
          : [];
      const baseColumnNames = isRecord(output.columnNames)
        ? Object.fromEntries(Object.entries(output.columnNames).map(([key, value]) => [key, String(value ?? '')])) as Record<string, string>
        : {};
      const outputColumnOrder = Array.isArray(output.columnOrder) ? output.columnOrder.filter((col) => typeof col === 'string') : [];
      const draftColumnNames = scriptStorageKey ? (postResponseColumnNameDrafts[scriptStorageKey] ?? {}) : {};
      const resolvedColumnNames = { ...baseColumnNames, ...draftColumnNames };
      const currentTableFilters = scriptStorageKey ? (postResponseTableFilters[scriptStorageKey] ?? [{ columnKey: '', value: '' }]) : [{ columnKey: '', value: '' }];
      const activeTableFilters = currentTableFilters.length > 0 ? currentTableFilters : [{ columnKey: '', value: '' }];
      const activeTableSort = scriptStorageKey ? (postResponseTableSorts[scriptStorageKey] ?? null) : null;

      const normalizeCellValue = (value: unknown): string => {
        if (value === null || value === undefined) {
          return '';
        }

        return typeof value === 'object' ? JSON.stringify(value) : String(value);
      };

      const compareCellValues = (left: unknown, right: unknown, direction: 'asc' | 'desc'): number => {
        const factor = direction === 'asc' ? 1 : -1;
        const leftValue = normalizeCellValue(left);
        const rightValue = normalizeCellValue(right);

        const leftDate = Date.parse(leftValue);
        const rightDate = Date.parse(rightValue);
        if (!Number.isNaN(leftDate) && !Number.isNaN(rightDate)) {
          return (leftDate - rightDate) * factor;
        }

        const leftNumber = Number(leftValue);
        const rightNumber = Number(rightValue);
        if (leftValue.trim() !== '' && rightValue.trim() !== '' && Number.isFinite(leftNumber) && Number.isFinite(rightNumber)) {
          return (leftNumber - rightNumber) * factor;
        }

        return leftValue.localeCompare(rightValue, undefined, { numeric: true, sensitivity: 'base' }) * factor;
      };

      const getColumnTooltip = (column: string): string => {
        const customName = resolvedColumnNames[column] ?? column;
        if (customName.trim() !== '' && customName !== column) {
          return `Nombre original: ${column}`;
        }

        return 'Click para renombrar encabezado';
      };

      const updateColumnName = (column: string, nextValue: string) => {
        if (!scriptStorageKey) {
          return;
        }

        setPostResponseColumnNameDrafts((current) => ({
          ...current,
          [scriptStorageKey]: {
            ...(current[scriptStorageKey] ?? resolvedColumnNames),
            [column]: nextValue,
          },
        }));
      };

      const saveColumnNames = () => {
        if (!scriptStorageKey) {
          return;
        }

        const draft = postResponseColumnNameDrafts[scriptStorageKey] ?? resolvedColumnNames;
        const normalized = Object.fromEntries(Object.entries(draft).map(([key, value]) => [key, String(value ?? '')])) as Record<string, string>;

        setFavoriteCommands((current) => current.map((entry) => {
          if (entry.id !== scriptStorageKey || !entry.postResponseScript) {
            return entry;
          }

          const serialized = JSON.stringify(normalized);
          let updatedScript = entry.postResponseScript;

          if (/columnNames:\s*\{[\s\S]*?\},/.test(updatedScript)) {
            updatedScript = updatedScript.replace(/columnNames:\s*\{[\s\S]*?\},/, `columnNames: ${serialized},`);
          } else if (updatedScript.includes('title: "custom-table-view",')) {
            updatedScript = updatedScript.replace('title: "custom-table-view",', `title: "custom-table-view",\n  columnNames: ${serialized},`);
          }

          return { ...entry, postResponseScript: updatedScript };
        }));

        setStatusMessage('Nombres de columna guardados en el script.');
      };

      const saveColumnOrder = (newOrder: string[]) => {
        if (!scriptStorageKey) {
          return;
        }

        setPostResponseColumnOrders((current) => ({
          ...current,
          [scriptStorageKey]: newOrder,
        }));

        setFavoriteCommands((current) => current.map((entry) => {
          if (entry.id !== scriptStorageKey || !entry.postResponseScript) {
            return entry;
          }

          const serialized = JSON.stringify(newOrder);
          let updatedScript = entry.postResponseScript;

          // Use a function-based replacement to avoid issues with special characters in the serialized data
          if (/columnOrder:\s*\[[\s\S]*?\]/.test(updatedScript)) {
            updatedScript = updatedScript.replace(/columnOrder:\s*\[[\s\S]*?\]/, `columnOrder: ${serialized}`);
          } else if (updatedScript.includes('columnNames:')) {
            updatedScript = updatedScript.replace(/(columnNames:\s*\{[\s\S]*?\}),/, (_match, columnNamesSection) => {
              return `${columnNamesSection},\n  columnOrder: ${serialized},`;
            });
          } else if (updatedScript.includes('title: "custom-table-view",')) {
            updatedScript = updatedScript.replace('title: "custom-table-view",', `title: "custom-table-view",\n  columnOrder: ${serialized},`);
          }

          return { ...entry, postResponseScript: updatedScript };
        }));

        setStatusMessage('Orden de columnas guardado en el script.');
      };

      const getOrderedColumns = (): string[] => {
        // Prioridad 1: Usar columnOrder del output devuelto por el script
        if (outputColumnOrder.length > 0) {
          return outputColumnOrder.filter((col) => columns.includes(col)).concat(columns.filter((col) => !outputColumnOrder.includes(col)));
        }

        // Prioridad 2: Usar orden guardado en el estado
        const savedOrder = scriptStorageKey ? (postResponseColumnOrders[scriptStorageKey] ?? []) : [];
        if (savedOrder.length > 0) {
          return savedOrder.filter((col) => columns.includes(col)).concat(columns.filter((col) => !savedOrder.includes(col)));
        }

        // Prioridad 3: Usar orden original
        return columns;
      };

      const handleColumnDragStart = (e: React.DragEvent<HTMLTableCellElement>, column: string) => {
        if (!scriptStorageKey) return;
        e.dataTransfer.effectAllowed = 'move';
        setDraggedColumnInfo({ scriptId: scriptStorageKey, columnKey: column });
      };

      const handleColumnDragOver = (e: React.DragEvent<HTMLTableCellElement>) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
      };

      const handleColumnDrop = (e: React.DragEvent<HTMLTableCellElement>, targetColumn: string) => {
        e.preventDefault();
        if (!draggedColumnInfo || !scriptStorageKey || draggedColumnInfo.scriptId !== scriptStorageKey) {
          setDraggedColumnInfo(null);
          return;
        }

        const sourceColumn = draggedColumnInfo.columnKey;
        if (sourceColumn === targetColumn) {
          setDraggedColumnInfo(null);
          return;
        }

        const orderedColumns = getOrderedColumns();
        const sourceIndex = orderedColumns.indexOf(sourceColumn);
        const targetIndex = orderedColumns.indexOf(targetColumn);

        if (sourceIndex === -1 || targetIndex === -1) {
          setDraggedColumnInfo(null);
          return;
        }

        const newOrder = [...orderedColumns];
        newOrder.splice(sourceIndex, 1);
        newOrder.splice(targetIndex, 0, sourceColumn);

        saveColumnOrder(newOrder);
        setDraggedColumnInfo(null);
      };

      const handleColumnDragEnd = () => {
        setDraggedColumnInfo(null);
      };

      const handleCopyTableToClipboard = async () => {
        try {
          const orderedCols = getOrderedColumns();
          const tsv = tableToTsv(orderedCols, sortedRows, resolvedColumnNames);
          await copyToClipboard(tsv);
          setStatusMessage('Tabla copiada al portapapeles. Puedes pegarla en Excel.');
        } catch (error) {
          setStatusMessage(`Error al copiar: ${error instanceof Error ? error.message : 'Desconocido'}`);
        }
      };

      const orderedColumns = getOrderedColumns();
      const availableFilterColumns = orderedColumns.map((column) => ({
        key: column,
        label: resolvedColumnNames[column] ?? column,
      }));
      const setTableFiltersForScript = (updater: (filters: PostResponseTableFilterState[]) => PostResponseTableFilterState[]) => {
        if (!scriptStorageKey) {
          return;
        }

        setPostResponseTableFilters((current) => {
          const previous = current[scriptStorageKey] ?? [{ columnKey: '', value: '' }];
          return {
            ...current,
            [scriptStorageKey]: updater(previous),
          };
        });
      };

      const getAvailableFilterValues = (columnKey: string): string[] => {
        if (!columnKey || !orderedColumns.includes(columnKey)) {
          return [];
        }

        return Array.from(new Set(rows.map((row) => normalizeCellValue(row[columnKey]))));
      };

      const effectiveFilters = activeTableFilters.filter(
        (filter) => filter.columnKey && filter.value !== '' && orderedColumns.includes(filter.columnKey),
      );
      const filteredRows = effectiveFilters.length > 0
        ? rows.filter((row) => effectiveFilters.every((filter) => normalizeCellValue(row[filter.columnKey]) === filter.value))
        : rows;
      const sortedRows = activeTableSort && activeTableSort.columnKey && orderedColumns.includes(activeTableSort.columnKey)
        ? filteredRows
            .map((row, index) => ({ row, index }))
            .sort((left, right) => {
              const result = compareCellValues(
                left.row[activeTableSort.columnKey],
                right.row[activeTableSort.columnKey],
                activeTableSort.direction,
              );
              return result !== 0 ? result : left.index - right.index;
            })
            .map(({ row }) => row)
        : filteredRows;

      const getFilterValueLabel = (value: string): string => (value === '' ? '(vacío)' : value);

      const toggleColumnSort = (column: string) => {
        if (!scriptStorageKey) {
          return;
        }

        setPostResponseTableSorts((current) => {
          const existing = current[scriptStorageKey];
          let nextSort: PostResponseTableSortState | null;

          if (existing?.columnKey !== column) {
            nextSort = { columnKey: column, direction: 'asc' };
          } else if (existing.direction === 'asc') {
            nextSort = { columnKey: column, direction: 'desc' };
          } else {
            nextSort = null;
          }

          return {
            ...current,
            [scriptStorageKey]: nextSort,
          };
        });
      };

      return (
        <div className="post-response-table-container">
          <div className="post-response-table-controls">
            <div className="post-response-table-filters">
              {activeTableFilters.map((filter, filterIndex) => {
                const activeFilterColumn = filter.columnKey && orderedColumns.includes(filter.columnKey)
                  ? filter.columnKey
                  : '';
                const availableFilterValues = getAvailableFilterValues(activeFilterColumn);

                return (
                  <div key={`table-filter-${filterIndex}`} className="post-response-table-filter-row">
                    <label className="field compact-field post-response-table-filter-field">
                      <span>Filtrar por columna</span>
                      <select
                        value={activeFilterColumn}
                        onChange={(event) => {
                          const nextColumnKey = event.target.value;
                          setTableFiltersForScript((filters) => filters.map((entry, index) => (
                            index === filterIndex
                              ? { columnKey: nextColumnKey, value: '' }
                              : entry
                          )));
                        }}
                      >
                        <option value="">Todas las columnas</option>
                        {availableFilterColumns.map((column) => (
                          <option key={`filter-column-${filterIndex}-${column.key}`} value={column.key}>
                            {column.label}
                          </option>
                        ))}
                      </select>
                    </label>

                    <label className="field compact-field post-response-table-filter-field">
                      <span>Filtrar por valor</span>
                      <select
                        value={filter.value}
                        onChange={(event) => {
                          setTableFiltersForScript((filters) => filters.map((entry, index) => (
                            index === filterIndex
                              ? { columnKey: activeFilterColumn, value: event.target.value }
                              : entry
                          )));
                        }}
                        disabled={!activeFilterColumn || availableFilterValues.length === 0}
                      >
                        <option value="">Todos los valores</option>
                        {availableFilterValues.map((value) => (
                          <option key={`filter-value-${filterIndex}-${activeFilterColumn}-${value}`} value={value}>
                            {getFilterValueLabel(value)}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                );
              })}

              <button
                type="button"
                className="ghost-button"
                onClick={() => {
                  setTableFiltersForScript((filters) => [...filters, { columnKey: '', value: '' }]);
                }}
              >
                Añadir filtro
              </button>

              <button
                type="button"
                className="ghost-button"
                onClick={() => {
                  setTableFiltersForScript((filters) => (filters.length > 1 ? filters.slice(0, -1) : filters));
                }}
                disabled={activeTableFilters.length <= 1}
              >
                Eliminar filtro
              </button>

              <button
                type="button"
                className="ghost-button"
                onClick={() => {
                  setTableFiltersForScript(() => [{ columnKey: '', value: '' }]);
                }}
                disabled={activeTableFilters.every((filter) => filter.columnKey === '' && filter.value === '')}
              >
                Limpiar filtros
              </button>

              <button
                type="button"
                className="ghost-button"
                onClick={handleCopyTableToClipboard}
                title={appLanguage === 'en' ? 'Copy table as TSV to paste into Excel' : 'Copiar tabla en formato TSV para pegar en Excel'}
              >
                {appLanguage === 'en' ? 'Copy table' : 'Copiar tabla'}
              </button>
            </div>
          </div>
          <div className="post-response-table-wrap">
            <table className="post-response-table">
              <thead>
                <tr>
                  {orderedColumns.map((column) => (
                    (() => {
                      const sortDirection = activeTableSort?.columnKey === column ? activeTableSort.direction : null;
                      const sortLabel = sortDirection === 'asc' ? '↑' : sortDirection === 'desc' ? '↓' : '↕';
                      const sortTitle = sortDirection === 'asc'
                        ? 'Ordenado ascendente. Click para ordenar descendente.'
                        : sortDirection === 'desc'
                          ? 'Ordenado descendente. Click para volver al orden original.'
                          : 'Ordenar por esta columna';

                      return (
                    <th
                      key={`script-column-${column}`}
                      className={`post-response-table-header-editable ${draggedColumnInfo?.columnKey === column ? 'dragging' : ''}`}
                      draggable
                      onDragStart={(e) => handleColumnDragStart(e, column)}
                      onDragOver={handleColumnDragOver}
                      onDrop={(e) => handleColumnDrop(e, column)}
                      onDragEnd={handleColumnDragEnd}
                      title={getColumnTooltip(column)}
                    >
                      <div className="post-response-table-header-content">
                        <input
                          type="text"
                          value={resolvedColumnNames[column] ?? column}
                          onChange={(event) => updateColumnName(column, event.target.value)}
                          onBlur={saveColumnNames}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter') {
                              saveColumnNames();
                            }
                          }}
                          title={getColumnTooltip(column)}
                          draggable={false}
                        />
                        <button
                          type="button"
                          className={`post-response-table-sort-button${sortDirection ? ' active' : ''}`}
                          onClick={(event) => {
                            event.preventDefault();
                            event.stopPropagation();
                            toggleColumnSort(column);
                          }}
                          title={sortTitle}
                          aria-label={sortTitle}
                        >
                          {sortLabel}
                        </button>
                      </div>
                    </th>
                      );
                    })()
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.length === 0 ? (
                  <tr>
                    <td colSpan={Math.max(orderedColumns.length, 1)}>Sin filas generadas por el script.</td>
                  </tr>
                ) : sortedRows.length === 0 ? (
                  <tr>
                    <td colSpan={Math.max(orderedColumns.length, 1)}>No hay filas que coincidan con los filtros seleccionados.</td>
                  </tr>
                ) : sortedRows.map((row, rowIndex) => (
                  <tr key={`script-row-${rowIndex}`}>
                    {orderedColumns.map((column) => {
                      const value = row[column];
                      const display = value === null || value === undefined ? '' : typeof value === 'object' ? JSON.stringify(value) : String(value);
                      return (
                        <td key={`script-row-${rowIndex}-${column}`} title={display}>{display}</td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      );
    }

    if (isScriptTableOutput(output)) {
      return (
        <div className="post-response-table-wrap">
          <table className="post-response-table">
            <thead>
              <tr>
                {output.columns.map((column) => (
                  <th key={`script-column-${column}`}>{column}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {output.rows.length === 0 ? (
                <tr>
                  <td colSpan={Math.max(output.columns.length, 1)}>Sin filas generadas por el script.</td>
                </tr>
              ) : output.rows.map((row, rowIndex) => (
                <tr key={`script-row-${rowIndex}`}>
                  {output.columns.map((column) => (
                    <td key={`script-row-${rowIndex}-${column}`}>{String((row[column] ?? '') as string)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    }

    return <pre>{formatJson(output)}</pre>;
  }

  function finalizeImportedRows(matrix: string[][], importedFileName: string, sourceLabel: string) {
    const normalizedRows = matrix
      .map((row) => row.map((cell) => String(cell ?? '')))
      .filter((row) => row.some((cell) => cell.trim() !== ''));

    if (normalizedRows.length === 0) {
      setRows([]);
      setFileName('');
      setImportErrors(['El archivo no contiene filas utilizables.']);
      setStatusMessage(`No se pudo importar ${importedFileName}: no hay filas con contenido.`);
      return;
    }

    let tupleRows = normalizedRows;
    let headers: string[] | null = null;
    const warnings: string[] = [];

    if (firstRowAsHeaders) {
      headers = normalizedRows[0].map((header, index) => header || `col${index + 1}`);
      tupleRows = normalizedRows.slice(1);

      const duplicates = headers.filter((header, index) => headers?.indexOf(header) !== index);
      if (duplicates.length > 0) {
        warnings.push(`Cabeceras duplicadas detectadas: ${Array.from(new Set(duplicates)).join(', ')}.`);
      }
    }

    const importedRows = tupleRows
      .filter((cells) => cells.some((cell) => cell.trim() !== ''))
      .map((cells, index) => {
        const expectedLength = headers ? headers.length : cells.length;

        if (cells.length !== expectedLength) {
          warnings.push(`Fila ${firstRowAsHeaders ? index + 2 : index + 1} tiene ${cells.length} valor(es); esperado ${expectedLength}.`);
        }

        return {
          rowNumber: firstRowAsHeaders ? index + 2 : index + 1,
          cells,
          fields: buildFieldMap(cells, headers),
        };
      });

    setRows(importedRows);
    setFileName(importedRows.length > 0 ? importedFileName : '');
    setSelectedRowIndex(0);
    setResults([]);
    setImportErrors(Array.from(new Set(warnings)));
    setStatusMessage(
      importedRows.length > 0
        ? `${sourceLabel} cargado: ${importedRows.length} fila(s)${warnings.length > 0 ? ` con ${Array.from(new Set(warnings)).length} aviso(s)` : ''}.`
        : `No se pudo importar ${importedFileName}.`,
    );
  }

  async function handleFileImport(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];

    if (!file) {
      return;
    }

    setRows([]);
    setFileName('');
    setResults([]);
    setImportErrors([]);
    setStatusMessage(`Procesando ${file.name}...`);

    const lowerName = file.name.toLowerCase();

    if (lowerName.endsWith('.xlsx') || lowerName.endsWith('.xls')) {
      try {
        const XLSX = await import('xlsx');
        const buffer = await file.arrayBuffer();
        const workbook = XLSX.read(buffer, { type: 'array' });
        const [firstSheetName] = workbook.SheetNames;
        const worksheet = firstSheetName ? workbook.Sheets[firstSheetName] : null;

        if (!worksheet) {
          setRows([]);
          setImportErrors(['El Excel no contiene hojas con datos.']);
          setStatusMessage(`No se pudo importar ${file.name}: no hay hojas disponibles.`);
          return;
        }

        const matrix = XLSX.utils.sheet_to_json<string[]>(worksheet, {
          header: 1,
          raw: false,
          defval: '',
        });

        finalizeImportedRows(matrix, file.name, 'Excel');
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Error desconocido al leer el Excel.';
        setRows([]);
        setImportErrors([message]);
        setStatusMessage(`No se pudo leer el Excel: ${message}`);
      }

      event.target.value = '';
      return;
    }

    Papa.parse<string[]>(file, {
      skipEmptyLines: 'greedy',
      complete: ({ data, errors }) => {
        const blockingErrors = errors.filter((error) => error.code !== 'UndetectableDelimiter');

        if (blockingErrors.length > 0) {
          setRows([]);
          setImportErrors(blockingErrors.map((error) => `Fila ${error.row ?? '?'}: ${error.message}`));
          setStatusMessage(`El CSV contiene ${blockingErrors.length} error(es). Revisa el formato y vuelve a cargarlo.`);
          return;
        }

        finalizeImportedRows(data, file.name, 'CSV');
        event.target.value = '';
      },
      error: (error) => {
        setRows([]);
        setImportErrors([error.message]);
        setStatusMessage(`No se pudo leer el CSV: ${error.message}`);
        event.target.value = '';
      },
    });
  }

  async function saveSecret() {
    const key = normalizeSecretKey(secretName);
    const value = secretValueRef.current?.value ?? '';

    if (!window.postais?.setSecret) {
      setStatusMessage('El almacenamiento privado solo esta disponible dentro de Electron.');
      return;
    }

    const result = await window.postais.setSecret({ key, value, scope: secretScope });

    if (!result.ok) {
      setStatusMessage(result.error ?? 'No se pudo guardar la variable privada.');
      return;
    }

    setSavedSecrets(result.secrets);
    setSecretName(getNextSecretNameSuggestion(result.secrets.map((secret) => secret.key)));
    if (secretValueRef.current) {
      secretValueRef.current.value = '';
    }
    setShowSecretValueInput(false);
    setStatusMessage(`Variable privada ${key} guardada con alcance ${secretScope === 'local' ? 'local seguro' : 'temporal'}.`);
  }

  async function deleteSecret(key: string) {
    if (!window.postais?.deleteSecret) {
      return;
    }

    const result = await window.postais.deleteSecret({ key });
    setSavedSecrets(result.secrets);
    setStatusMessage(`Variable privada ${key} eliminada.`);
  }

  function validateBatch(rowsToSend: ImportedRow[], endpointOverride?: string, tupleId?: string) {
    if (!window.postais?.sendRequest) {
      throw new Error('La API nativa no esta disponible. Ejecuta la app dentro de Electron.');
    }

    const effectiveEndpoint = endpointOverride ?? (composedEndpoint || endpoint);
    const resolvedEndpoint = resolveEndpointWithPathParams(effectiveEndpoint, tupleId);
    const resolvedRawForValidation = method !== 'GET' && bodyMode === 'RAW'
      ? (tupleId !== undefined
        ? resolveRawBodyForPostTuple(tupleId)
        : resolveRawBodyForEndpoint(effectiveEndpoint))
      : '';

    if (!effectiveEndpoint.trim()) {
      throw new Error('Define una URL de destino antes de enviar.');
    }


    if (authorizationScheme === 'BASIC') {
      const usernameKey = basicAuthUsernameSecretKey.trim();
      const passwordKey = basicAuthPasswordSecretKey.trim();

      if (!usernameKey || !passwordKey) {
        throw new Error('Selecciona variables privadas para Username y Password de Basic Auth.');
      }

      if (!savedSecretKeys.includes(usernameKey)) {
        throw new Error(`La variable privada ${usernameKey} (Username) no esta disponible.`);
      }

      if (!savedSecretKeys.includes(passwordKey)) {
        throw new Error(`La variable privada ${passwordKey} (Password) no esta disponible.`);
      }
    }

    const requiredVariables = extractPlaceholders(
      resolvedEndpoint,
      headersText,
      queryText,
      ...(method !== 'GET' && bodyMode === 'JSON' ? [bodyTemplateText] : []),
      ...(method !== 'GET' && bodyMode === 'RAW' ? [resolvedRawForValidation] : []),
    );

    const missingColumns = requiredVariables.filter((column) => !csvColumns.includes(column));

    if (missingColumns.length > 0) {
      throw new Error(`Faltan columnas requeridas en el archivo importado: ${missingColumns.join(', ')}.`);
    }

    if (savedSecretKeys.length === 0 && [
      resolvedEndpoint,
      headersText,
      queryText,
      ...(method !== 'GET' && bodyMode === 'JSON' ? [bodyTemplateText] : []),
      ...(method !== 'GET' && bodyMode === 'RAW' ? [resolvedRawForValidation] : []),
    ].some((source) => source.includes('{{secret:'))) {
      throw new Error('Hay placeholders privados definidos pero no existe ninguna variable privada cargada.');
    }

    createRequestPreview(rowsToSend[0], endpointOverride, tupleId);
  }

  function formatRawForValidation(raw: string): string {
    if (raw === '') {
      return '(vacio)';
    }

    const compact = raw.replace(/\s+/g, ' ').trim();
    if (compact.length <= 80) {
      return compact;
    }

    return `${compact.slice(0, 80)}...`;
  }

  function buildPostTupleValidationLines(): string[] {
    return postEndpointTuples
      .map((endpointValue, index) => ({
        endpointValue: endpointValue.trim(),
        tupleId: postEndpointTupleIds[index] ?? '',
        displayIndex: index + 1,
      }))
      .filter((item) => item.endpointValue !== '')
      .map((item) => {
        const raw = resolveRawBodyForPostTuple(item.tupleId);
        const resolvedEndpoint = resolveEndpointWithPathParams(item.endpointValue, item.tupleId);
        return `POST ${item.displayIndex}: ${resolvedEndpoint} | RAW: ${formatRawForValidation(raw)}`;
      });
  }

  async function dispatchRows(targetRows: ImportedRow[], endpointOverrides?: string[], endpointTupleIds?: string[], batchMode = false) {
    const rawEndpoints = endpointOverrides ?? [composedEndpoint || endpoint];
    const normalizedTargets = rawEndpoints
      .map((value, index) => ({
        endpoint: value.trim(),
        tupleId: endpointTupleIds ? ((endpointTupleIds[index] ?? '').trim() || undefined) : undefined,
      }))
      .filter((item) => item.endpoint !== '');

    if (normalizedTargets.length === 0) {
      const validationError = 'Define al menos un endpoint de destino antes de enviar.';
      setDispatchErrors([validationError]);
      setStatusMessage(validationError);
      scrollToResultsPanel();
      return;
    }

    try {
      validateBatch(targetRows, normalizedTargets[0]?.endpoint, normalizedTargets[0]?.tupleId);
    } catch (error) {
      const validationError = error instanceof Error ? error.message : 'No se pudo validar el lote.';
      setDispatchErrors([validationError]);
      setStatusMessage(validationError);
      scrollToResultsPanel();
      return;
    }

    const postais = window.postais;
    if (!postais) {
      setStatusMessage('La API nativa no esta disponible. Ejecuta la app dentro de Electron.');
      return;
    }

    setIsSending(true);
    setResults([]);
    setDispatchErrors([]);
    stopRequestedRef.current = false;

    try {
      const nextResults: DispatchResult[] = [];
      const collectedErrors: string[] = [];

      for (const [endpointIndex, target] of normalizedTargets.entries()) {
        const targetEndpoint = target.endpoint;
        const targetTupleId = target.tupleId;
        for (const [index, row] of targetRows.entries()) {
          if (stopRequestedRef.current) {
            setStatusMessage(`Envio detenido. ${nextResults.length} solicitudes procesadas.`);
            break;
          }

          setStatusMessage(`Enviando endpoint ${endpointIndex + 1}/${normalizedTargets.length} fila ${index + 1}/${targetRows.length}...`);

          let requestPreview: RequestPreview;
          let payload: PostRequestPayload;

          try {
            requestPreview = createRequestPreview(row, targetEndpoint, targetTupleId);
            payload = buildPayload(row, targetEndpoint, targetTupleId);
          } catch (error) {
            const templateError = error instanceof Error ? error.message : 'Error de plantilla';
            collectedErrors.push(`Fila ${row.rowNumber} (${targetEndpoint}): ${templateError}`);
            nextResults.push({
              ok: false,
              method,
              status: 0,
              statusText: 'Template Error',
              durationMs: 0,
              finalUrl: targetEndpoint,
              responseBody: templateError,
              responseHeaders: {},
              errorDetail: templateError,
              rowNumber: index + 1,
              row,
              receivedAt: new Date().toISOString(),
              requestPreview: {
                method,
                url: targetEndpoint,
                headers: {},
                query: {},
                bodyMode,
              },
            });
            setResults([...nextResults]);
            setDispatchErrors([...new Set(collectedErrors)]);

            if (stopOnError) {
              setStatusMessage('Proceso detenido por error de plantilla.');
              break;
            }

            continue;
          }

          const response = await postais.sendRequest(payload);
          nextResults.push({
            ...response,
            rowNumber: index + 1,
            row,
            requestPreview,
            receivedAt: new Date().toISOString(),
          });
          setResults([...nextResults]);
          if (!batchMode) {
            registerHistoryEntry(row, requestPreview, response);
          }

          if (!response.ok) {
            collectedErrors.push(
              `Fila ${row.rowNumber} (${targetEndpoint}): ${response.errorDetail ?? `HTTP ${response.status} ${response.statusText}`}`,
            );
            setDispatchErrors([...new Set(collectedErrors)]);
            if (isUnauthorizedResult(response)) {
              markBasicAuthFieldsAsInvalidForUnauthorized();
            }
          }

          if (!response.ok && stopOnError) {
            setStatusMessage(`Proceso detenido por error en la fila ${index + 1}.`);
            break;
          }

          if (delayMs > 0 && (index < targetRows.length - 1 || endpointIndex < normalizedTargets.length - 1)) {
            await delay(delayMs);
          }
        }

        if (stopRequestedRef.current || (stopOnError && collectedErrors.length > 0)) {
          break;
        }
      }

      if (!stopRequestedRef.current) {
        const successCount = nextResults.filter((result) => result.ok).length;
        setStatusMessage(`${method} completado. ${successCount}/${nextResults.length} solicitudes correctas.`);
      }

      const uniqueErrors = [...new Set(collectedErrors)];
      setDispatchErrors(uniqueErrors);
      if (uniqueErrors.length > 0) {
        scrollToResultsPanel();
      }

      if (batchMode) {
        registerBatchHistoryEntry(
          method,
          normalizedTargets.map((target) => target.endpoint),
          nextResults,
          { fileName, sourceColumns: csvColumns, hasHeaderRow: firstRowAsHeaders },
        );
      }
    } finally {
      setIsSending(false);
      stopRequestedRef.current = false;
    }
  }

  async function dispatchGetTuples(targetEndpoints: string[], targetTupleIds?: string[], batchMode = false) {
    const postais = window.postais;
    if (!postais) {
      setStatusMessage('La API nativa no esta disponible. Ejecuta la app dentro de Electron.');
      return;
    }

    const normalizedPairs = targetEndpoints
      .map((value, i) => ({ endpoint: value.trim(), tupleId: targetTupleIds?.[i] }))
      .filter((pair) => pair.endpoint !== '');
    if (normalizedPairs.length === 0) {
      setDispatchErrors(['No hay endpoints GET configurados.']);
      setStatusMessage('Agrega al menos un endpoint GET antes de enviar.');
      scrollToResultsPanel();
      return;
    }

    setIsSending(true);
    setResults([]);
    setDispatchErrors([]);
    stopRequestedRef.current = false;

    try {
      const nextResults: DispatchResult[] = [];
      const collectedErrors: string[] = [];

      for (const [index, { endpoint: endpointTuple, tupleId }] of normalizedPairs.entries()) {
        if (stopRequestedRef.current) {
          setStatusMessage(`Envio GET detenido. ${nextResults.length} endpoint(s) procesado(s).`);
          break;
        }

        setStatusMessage(`Enviando GET ${index + 1} de ${normalizedPairs.length}...`);

        const tupleRow: ImportedRow = {
          rowNumber: index + 1,
          cells: [endpointTuple],
          fields: { endpoint: endpointTuple, col1: endpointTuple },
        };

        let requestPreview: RequestPreview;
        let payload: PostRequestPayload;

        try {
          requestPreview = createRequestPreview(tupleRow, endpointTuple, tupleId);
          payload = buildPayload(tupleRow, endpointTuple, tupleId);
        } catch (error) {
          const templateError = error instanceof Error ? error.message : 'Error de plantilla';
          collectedErrors.push(`GET ${index + 1}: ${templateError}`);
          nextResults.push({
            ok: false,
            method: 'GET',
            status: 0,
            statusText: 'Template Error',
            durationMs: 0,
            finalUrl: endpointTuple,
            responseBody: templateError,
            responseHeaders: {},
            errorDetail: templateError,
            rowNumber: index + 1,
            row: tupleRow,
            receivedAt: new Date().toISOString(),
            requestPreview: {
              method: 'GET',
              url: endpointTuple,
              headers: {},
              query: {},
              bodyMode: 'RAW',
            },
          });
          setResults([...nextResults]);

          if (stopOnError) {
            setStatusMessage('Proceso GET detenido por error.');
            break;
          }

          continue;
        }

        const response = await postais.sendRequest(payload);
        nextResults.push({
          ...response,
          rowNumber: index + 1,
          row: tupleRow,
          requestPreview,
          receivedAt: new Date().toISOString(),
        });
        setResults([...nextResults]);
        if (!batchMode) {
          registerHistoryEntry(tupleRow, requestPreview, response);
        }

        if (!response.ok) {
          collectedErrors.push(`GET ${index + 1}: ${response.errorDetail ?? `${response.status} ${response.statusText}`}`);
          setDispatchErrors([...new Set(collectedErrors)]);
          if (isUnauthorizedResult(response)) {
            markBasicAuthFieldsAsInvalidForUnauthorized();
          }
        }

        if (!response.ok && stopOnError) {
          setStatusMessage(`Proceso GET detenido por error en endpoint ${index + 1}.`);
          break;
        }

        if (delayMs > 0 && index < normalizedPairs.length - 1) {
          await delay(delayMs);
        }
      }

      if (!stopRequestedRef.current) {
        const successCount = nextResults.filter((result) => result.ok).length;
        setStatusMessage(`GET completado. ${successCount}/${nextResults.length} solicitudes correctas.`);
      }

      const uniqueErrors = [...new Set(collectedErrors)];
      setDispatchErrors(uniqueErrors);
      if (uniqueErrors.length > 0) {
        scrollToResultsPanel();
      }

      if (batchMode && nextResults.length === 1) {
        const [result] = nextResults;
        registerHistoryEntry(result.row, result.requestPreview, result);
      } else if (batchMode) {
        registerBatchHistoryEntry(
          'GET',
          normalizedPairs.map((pair) => pair.endpoint),
          nextResults,
          { sourceColumns: ['endpoint'] },
        );
      }
    } finally {
      setIsSending(false);
      stopRequestedRef.current = false;
    }
  }

  function updateGetEndpointTuple(index: number, value: string) {
    const previousValue = getEndpointTuples[index] ?? '';
    const tupleId = getEndpointTupleIds[index] ?? '';
    const preparedValue = value;

    const nextRuntimeParams = reconcileEditedEndpointParamValues(
      previousValue,
      preparedValue,
      tupleId ? (endpointRuntimeParamsByTupleId[tupleId] ?? pathParamValues[previousValue] ?? {}) : (pathParamValues[previousValue] ?? {}),
      tupleId || null,
      endpointRuntimeParamsByTupleId,
      pathParamValues,
    );

    const nextRuntime = tupleId
      ? { ...endpointRuntimeParamsByTupleId, [tupleId]: nextRuntimeParams }
      : endpointRuntimeParamsByTupleId;
    const nextPath = tupleId
      ? pathParamValues
      : { ...pathParamValues, [preparedValue]: nextRuntimeParams };

    const syncedState = syncMatchingParamValuesAcrossTuples(nextRuntime, nextPath);

    setGetEndpointTuples((current) => current.map((item, itemIndex) => (itemIndex === index ? preparedValue : item)));
    setEndpointRuntimeParamsByTupleId(syncedState.runtimeParamsByTupleId);
    setPathParamValues(syncedState.pathParamValues);
    setHideGetEndpointMatchesByIndex((current) => ({ ...current, [index]: false }));
  }

  function syncEndpointTupleParamState(index: number, method: 'GET' | 'POST') {
    const tupleId = method === 'GET' ? (getEndpointTupleIds[index] ?? '') : (postEndpointTupleIds[index] ?? '');
    const currentValue = method === 'GET' ? (getEndpointTuples[index] ?? '') : (postEndpointTuples[index] ?? '');
    const snapshotKey = tupleId || `${method}-${index}`;
    const previousEndpoint = endpointTupleEditSnapshotRef.current[snapshotKey] ?? currentValue;
    const currentParams = tupleId ? (endpointRuntimeParamsByTupleId[tupleId] ?? {}) : (pathParamValues[currentValue] ?? {});
    const reconciled = reconcileEditedEndpointParamValues(
      previousEndpoint,
      currentValue,
      currentParams,
      tupleId || null,
      endpointRuntimeParamsByTupleId,
      pathParamValues,
    );

    const nextRuntime = tupleId
      ? {
          ...endpointRuntimeParamsByTupleId,
          [tupleId]: reconciled,
        }
      : endpointRuntimeParamsByTupleId;

    const nextPath = tupleId
      ? pathParamValues
      : {
          ...pathParamValues,
          [currentValue]: reconciled,
        };

    const syncedState = syncMatchingParamValuesAcrossTuples(nextRuntime, nextPath, reconciled);
    setEndpointRuntimeParamsByTupleId(syncedState.runtimeParamsByTupleId);
    setPathParamValues(syncedState.pathParamValues);

    endpointTupleEditSnapshotRef.current[snapshotKey] = currentValue;
  }

  function applyRuntimeParamValueChange(tupleId: string | null, endpointKey: string, paramName: string, nextValue: string) {
    const nextRuntime = { ...endpointRuntimeParamsByTupleId };
    const nextPath = { ...pathParamValues };

    if (tupleId) {
      nextRuntime[tupleId] = {
        ...(nextRuntime[tupleId] ?? {}),
        [paramName]: nextValue,
      };
    } else {
      nextPath[endpointKey] = {
        ...(nextPath[endpointKey] ?? {}),
        [paramName]: nextValue,
      };
    }

    const syncedState = syncMatchingParamValuesAcrossTuples(nextRuntime, nextPath, { [paramName]: nextValue });
    setEndpointRuntimeParamsByTupleId(syncedState.runtimeParamsByTupleId);
    setPathParamValues(syncedState.pathParamValues);
  }

  function addGetEndpointTuple() {
    keepComposerInPlace();
    const newTupleId = createHistoryId();
    setGetEndpointTuples((current) => [...current, '']);
    setGetEndpointTupleIds((current) => [...current, newTupleId]);
    setSelectedGetEndpointIndex(getEndpointTuples.length);
  }

  function removeGetEndpointTuple(index: number) {
    setGetEndpointTuples((current) => {
      if (current.length <= 1) {
        return [''];
      }

      const next = current.filter((_, itemIndex) => itemIndex !== index);
      setSelectedGetEndpointIndex((selected) => Math.min(selected, next.length - 1));
      setFocusedGetEndpointIndex((selected) => {
        if (selected === null) {
          return null;
        }

        if (selected === index) {
          return null;
        }

        return selected > index ? selected - 1 : selected;
      });
      setHideGetEndpointMatchesByIndex((currentHidden) => {
        const remapped: Record<number, boolean> = {};
        Object.entries(currentHidden).forEach(([rawIndex, hidden]) => {
          const numericIndex = Number(rawIndex);
          if (Number.isNaN(numericIndex) || numericIndex === index) {
            return;
          }

          remapped[numericIndex > index ? numericIndex - 1 : numericIndex] = hidden;
        });

        return remapped;
      });
      return next;
    });
    setGetEndpointTupleIds((current) => {
      if (current.length <= 1) {
        return current;
      }
      const next = current.filter((_, itemIndex) => itemIndex !== index);
      setEndpointRuntimeParamsByTupleId((prev) => {
        const nextParams = { ...prev };
        delete nextParams[current[index] ?? ''];
        return nextParams;
      });
      return next;
    });
  }

  async function executeFavoriteRequest(entry: FavoriteRequestEntry) {
    const postais = window.postais;
    if (!postais) {
      setStatusMessage('La API nativa no esta disponible. Ejecuta la app dentro de Electron.');
      return;
    }

    setIsSending(true);
    setDispatchErrors([]);
    setResults([]);

    try {
      const response = await postais.sendRequest({
        method: entry.method,
        url: entry.url,
        headers: entry.headers,
        query: entry.query,
        bodyMode: entry.bodyMode,
        body: entry.body,
        timeoutMs: entry.timeoutMs,
        allowInsecureTls: entry.allowInsecureTls,
      });

      const row: ImportedRow = {
        rowNumber: 1,
        cells: [entry.url],
        fields: { endpoint: entry.url, col1: entry.url },
      };

      const preview: RequestPreview = {
        method: entry.method,
        url: entry.url,
        headers: entry.headers,
        query: entry.query,
        bodyMode: entry.bodyMode,
        body: entry.body,
      };

      setMethod(entry.method);
      setResults([{
        ...response,
        rowNumber: 1,
        row,
        requestPreview: preview,
        receivedAt: new Date().toISOString(),
      }]);

      registerHistoryEntry(row, preview, response);
      if (!response.ok) {
        setDispatchErrors([response.errorDetail ?? `${response.status} ${response.statusText}`]);
        if (isUnauthorizedResult(response)) {
          markBasicAuthFieldsAsInvalidForUnauthorized();
        }
      }

      setActiveSection('history');
      setStatusMessage(`Peticion favorita ejecutada: ${entry.name}.`);
    } finally {
      setIsSending(false);
    }
  }

  function requestSendCurrentRow() {
    const selectedRow = rows[selectedRowIndex] ?? { rowNumber: 1, cells: [], fields: {} };
    const sendingWithoutRows = rows.length === 0;
    const selectedTupleRaw = method !== 'GET' && bodyMode === 'RAW' ? resolveRawBodyForPostTuple(selectedPostEndpointTupleId) : '';
    const selectedResolvedEndpoint = method !== 'GET'
      ? resolveEndpointWithPathParams(selectedPostEndpoint || endpoint, selectedPostEndpointTupleId)
      : (composedEndpoint || endpoint);
    const sendingEmptyRaw = method !== 'GET' && bodyMode === 'RAW' && sendingWithoutRows && selectedTupleRaw.trim() === '';

    openConfirmDialog(
      {
        title: 'Confirmar envio de fila',
        description: 'Se va a enviar la fila actualmente seleccionada.',
        detailLines: [
          `Metodo: ${method}`,
          `Fila: ${selectedRow.rowNumber}`,
          `Endpoint: ${selectedResolvedEndpoint}`,
          ...(method !== 'GET' && bodyMode === 'RAW' ? [`RAW asociado: ${formatRawForValidation(selectedTupleRaw)}`] : []),
          ...(sendingWithoutRows ? ['Sin CSV: se enviara una solicitud unica.'] : []),
          ...(sendingEmptyRaw ? ['Aviso: el body RAW se enviara vacio.'] : []),
          ...(method !== 'GET' && method !== 'POST' ? [`Aviso: vas a lanzar una operación ${method} que puede modificar datos.`] : []),
        ],
        confirmLabel: 'Enviar fila',
        sessionKey: method !== 'GET' && method !== 'POST' ? `send-${method}-current-row` : 'send-current-row',
        requiredConfirmation: method !== 'GET' && method !== 'POST' ? 'CONFIRMAR' : undefined,
      },
      () => {
        dispatchRows(rows.length === 0 ? [selectedRow] : rows.slice(selectedRowIndex, selectedRowIndex + 1), method !== 'GET' ? [selectedPostEndpoint] : undefined, method !== 'GET' ? [selectedPostEndpointTupleId] : undefined);
      },
    );
  }

  function requestSendBatch() {
    const rowsToSend = rows.length === 0 ? [{ rowNumber: 1, cells: [], fields: {} }] : rows;
    const sendingWithoutRows = rows.length === 0;
    const selectedTupleRaw = method !== 'GET' && bodyMode === 'RAW' ? resolveRawBodyForPostTuple(selectedPostEndpointTupleId) : '';
    const sendingEmptyRaw = method !== 'GET' && bodyMode === 'RAW' && sendingWithoutRows && selectedTupleRaw.trim() === '';
    const activePostCount = postEndpointTuples.filter((item) => item.trim() !== '').length;
    const postTupleValidationLines = method !== 'GET' && bodyMode === 'RAW' ? buildPostTupleValidationLines() : [];

    openConfirmDialog(
      {
        title: 'Confirmar envio de lote',
        description: 'Se va a enviar el lote completo configurado en pantalla.',
        detailLines: [
          `Metodo: ${method}`,
          `Filas: ${rowsToSend.length}`,
          ...(method !== 'GET' ? [`Endpoints ${method}: ${activePostCount}`] : [`Endpoint: ${composedEndpoint || endpoint}`]),
          ...postTupleValidationLines,
          ...(sendingWithoutRows ? ['Sin CSV: se enviara una solicitud unica.'] : []),
          ...(sendingEmptyRaw ? ['Aviso: el body RAW se enviara vacio.'] : []),
          ...(method !== 'GET' && method !== 'POST' ? [`Aviso: vas a lanzar una operación ${method} que puede modificar datos.`] : []),
        ],
        confirmLabel: 'Enviar lote',
        sessionKey: method !== 'GET' && method !== 'POST' ? `send-${method}-batch` : 'send-post-batch',
        requiredConfirmation: method !== 'GET' && method !== 'POST' ? 'CONFIRMAR' : undefined,
      },
      () => {
        dispatchRows(rowsToSend, method !== 'GET' ? postEndpointTuples : undefined, method !== 'GET' ? postEndpointTupleIds : undefined, true);
      },
    );
  }

  function requestSendActiveGet() {
    openConfirmDialog(
      {
        title: 'Confirmar GET activo',
        description: 'Se va a lanzar el endpoint GET actualmente seleccionado.',
        detailLines: [`Endpoint: ${selectedGetEndpoint || '(vacio)'}`],
        confirmLabel: 'Enviar GET',
        sessionKey: 'send-get-active',
      },
      () => {
        dispatchGetTuples([selectedGetEndpoint], [getEndpointTupleIds[selectedGetEndpointIndex] ?? '']);
      },
    );
  }

  function requestSendGetBatch() {
    const activeCount = getEndpointTuples.filter((item) => item.trim() !== '').length;
    openConfirmDialog(
      {
        title: 'Confirmar lote GET',
        description: 'Se van a lanzar todos los endpoints GET configurados.',
        detailLines: [`Total endpoints: ${activeCount}`],
        confirmLabel: 'Enviar lote GET',
        sessionKey: 'send-get-batch',
      },
      () => {
        dispatchGetTuples(getEndpointTuples, getEndpointTupleIds, true);
      },
    );
  }

  function requestExecuteFavorite(entry: FavoriteRequestEntry) {
    const requiresMutationConfirmation = entry.method === 'PUT' || entry.method === 'PATCH' || entry.method === 'DELETE';
    openConfirmDialog(
      {
        title: 'Confirmar repeticion de favorito',
        description: requiresMutationConfirmation
          ? `Vas a lanzar una operación ${entry.method} que puede modificar datos.`
          : 'Se va a repetir una peticion favorita completa.',
        detailLines: [`Nombre: ${entry.name}`, `Metodo: ${entry.method}`, `URL: ${entry.url}`],
        confirmLabel: 'Repetir peticion',
        sessionKey: requiresMutationConfirmation ? `repeat-favorite-${entry.method}` : 'repeat-favorite-request',
        requiredConfirmation: requiresMutationConfirmation ? 'CONFIRMAR' : undefined,
      },
      () => {
        void executeFavoriteRequest(entry);
      },
    );
  }

  return (
    <div className="app-shell">
      <ScrollJumpButtons />
      <div className="visually-hidden" aria-live="polite" aria-atomic="true">
        {statusMessage}
      </div>
      <aside className="hero-panel">
        <p className="eyebrow">PostAIs</p>
        <h1>Aplicación para procesamiento de mensajería API REST</h1>
        <button
          type="button"
          className="theme-toggle-button"
          onClick={() => setIsNightMode((current) => !current)}
          aria-label={isNightMode ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro'}
          title={isNightMode ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro'}
        >
          <span className="theme-toggle-icon" aria-hidden="true">{isNightMode ? '☀️' : '🌙'}</span>
          {isNightMode ? 'Modo claro' : 'Modo oscuro'}
        </button>

        <div className="status-card">
          <span className="status-label">Estado</span>
          <strong>{statusMessage}</strong>
          <span>{fileName ? `Archivo actual: ${fileName}` : 'Sin archivo cargado'}</span>
        </div>

        <div className="section-nav" role="tablist" aria-label="Secciones principales">
          <button
            type="button"
            className={`section-nav-button ${activeSection === 'composer' ? 'section-nav-button-active' : ''}`}
            onClick={() => openSection('composer')}
            aria-pressed={activeSection === 'composer'}
          >
            Inicio
          </button>
          <button
            type="button"
            className={`section-nav-button ${activeSection === 'history' ? 'section-nav-button-active' : ''}`}
            onClick={() => openSection('history')}
            aria-pressed={activeSection === 'history'}
          >
            Historial ({requestHistory.length})
          </button>
          <button
            type="button"
            className={`section-nav-button ${activeSection === 'favorites' ? 'section-nav-button-active' : ''}`}
            onClick={() => openSection('favorites')}
            aria-pressed={activeSection === 'favorites'}
          >
            Favoritos (E:{favoriteBaseEndpoints.length} y C:{favoriteCommands.length})
          </button>
        </div>

        <div className="secrets-menu">
          <button type="button" className="secrets-menu-toggle" onClick={() => setShowSecretsMenu(!showSecretsMenu)}>
            <span className={`menu-arrow ${showSecretsMenu ? 'open' : ''}`}>▶</span>
            Variables privadas ({savedSecrets.length})
          </button>

          {showSecretsMenu ? (
            <div className="secrets-menu-content">
              <p className="muted-small">Guarda secretos para autenticacion en solicitudes de forma temporal o persistente entre sesiones.</p>
              <div className="secret-form-row">
                <label className="field compact-field">
                  <span>Nombre</span>
                  <input value={secretName} onChange={(event) => setSecretName(event.target.value)} placeholder="API_TOKEN" />
                </label>
                <label className="field compact-field">
                  <span>Persistencia</span>
                  <select value={secretScope} onChange={(event) => setSecretScope(event.target.value as SecretScope)}>
                    <option value="temporary">Temporal</option>
                    <option value="local">Local segura</option>
                  </select>
                </label>
                <label className="field stretch-row">
                  <span>Valor privado</span>
                  <div className="secret-value-input-row">
                    <input
                      ref={secretValueRef}
                      type={showSecretValueInput ? 'text' : 'password'}
                      placeholder="Token..."
                      autoComplete="off"
                    />
                    <button
                      type="button"
                      className="ghost-button secret-visibility-button"
                      onClick={() => setShowSecretValueInput((current) => !current)}
                      aria-label={showSecretValueInput ? 'Ocultar valor privado' : 'Mostrar valor privado'}
                      title={showSecretValueInput ? 'Ocultar valor privado' : 'Mostrar valor privado'}
                    >
                      {showSecretValueInput ? (
                        <svg aria-hidden="true" viewBox="0 0 24 24" className="secret-visibility-icon">
                          <path d="M1.5 12s3.8-6.5 10.5-6.5S22.5 12 22.5 12 18.7 18.5 12 18.5 1.5 12 1.5 12Z" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                          <circle cx="12" cy="12" r="3.2" fill="none" stroke="currentColor" strokeWidth="1.8" />
                        </svg>
                      ) : (
                        <svg aria-hidden="true" viewBox="0 0 24 24" className="secret-visibility-icon">
                          <path d="M3 3l18 18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
                          <path d="M10.6 5.8A11 11 0 0 1 12 5.5c6.7 0 10.5 6.5 10.5 6.5a17.8 17.8 0 0 1-4 4.7" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                          <path d="M6.2 6.2A18.2 18.2 0 0 0 1.5 12S5.3 18.5 12 18.5c1.8 0 3.4-.5 4.8-1.2" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                          <path d="M9.9 9.9A3.2 3.2 0 0 0 14.1 14.1" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                        </svg>
                      )}
                    </button>
                  </div>
                </label>
                <button type="button" className="primary-button compact" onClick={saveSecret}>
                  Guardar
                </button>
              </div>
              <div className="chip-row">
                {savedSecretKeys.length > 0 ? (
                  savedSecretKeys.map((key) => (
                    <button key={key} type="button" className="chip chip-button" onClick={() => deleteSecret(key)}>
                      {key} ({savedSecretsByKey[key] === 'local' ? 'local' : 'temp'}) x
                    </button>
                  ))
                ) : (
                  <span className="muted-small">No hay secretos.</span>
                )}
              </div>
            </div>
          ) : null}
        </div>

        <div className="app-settings-launch">
          <button
            type="button"
            className="secrets-menu-toggle"
            onClick={() => setShowSettingsDialog(true)}
            aria-haspopup="dialog"
            aria-expanded={showSettingsDialog}
          >
            <span className="theme-toggle-icon" aria-hidden="true">⚙</span>
            Configuracion
          </button>
        </div>
      </aside>

      <main className="workspace-panel" ref={workspacePanelRef}>
        <input
          ref={historyImportInputRef}
          type="file"
          accept=".json,application/json"
          className="visually-hidden"
          onChange={importHistoryCollection}
        />
        <input
          ref={favoriteRequestsImportInputRef}
          type="file"
          accept=".json,application/json"
          className="visually-hidden"
          onChange={importFavoriteRequests}
        />
        <input
          ref={favoriteBaseEndpointsImportInputRef}
          type="file"
          accept=".json,application/json"
          className="visually-hidden"
          onChange={importFavoriteBaseEndpoints}
        />
        <input
          ref={favoriteCommandsImportInputRef}
          type="file"
          accept=".json,application/json"
          className="visually-hidden"
          onChange={importFavoriteCommands}
        />

        {activeSection === 'composer' ? (
          <>
        <section className="panel grid-panel grid-panel-wide">
          <label className="field compact-field">
            <span>Vista</span>
            <select value={interfaceMode} onChange={(event) => setInterfaceMode(event.target.value as InterfaceMode)}>
              <option value="basic">Basica</option>
              <option value="advanced">Avanzada</option>
            </select>
          </label>

          <label className="field compact-field">
            <span>Entorno favorito por defecto</span>
            <select value={favoriteEnvironment} onChange={(event) => setFavoriteEnvironment(event.target.value as FavoriteEnvironment)}>
              <option value="DEV">DEV</option>
              <option value="PROD">PROD</option>
              <option value="QA">QA</option>
            </select>
          </label>

          <label className="field compact-field">
            <span>Metodo</span>
            <select value={method} onChange={(event) => setMethod(event.target.value as HttpMethod)}>
              <option value={method} hidden>{method}</option>
              {visibleMethodOptions
                .filter((candidateMethod) => candidateMethod !== method)
                .map((candidateMethod) => (
                  <option key={`method-option-${candidateMethod}`} value={candidateMethod}>
                    {candidateMethod}
                  </option>
                ))}
            </select>
          </label>

          {interfaceMode === 'advanced' ? (
            <>
              <label className="field compact-field">
                <span>Autenticacion</span>
                <select value={authorizationScheme} onChange={(event) => {
                  setAuthorizationScheme(event.target.value as AuthorizationScheme);
                  setShowBasicAuthFieldErrors(false);
                  setAuthSelectionSource('manual');
                }}>
                  <option value="NONE">Sin autenticacion</option>
                  <option value="BASIC">Basic Auth</option>
                </select>
                {authorizationScheme === 'BASIC' && authSelectionSource ? (
                  <p className="muted-small">
                    {authSelectionSource === 'auto' ? 'Autodetectada desde variables privadas.' : 'Configurada manualmente.'}
                  </p>
                ) : null}
              </label>

              <label className={`field compact-field ${showBasicAuthFieldErrors && authorizationScheme === 'BASIC' ? 'auth-field-error' : ''}`}>
                <span>Username</span>
                <select
                  value={basicAuthUsernameSecretKey}
                  onChange={(event) => {
                    setBasicAuthUsernameSecretKey(event.target.value);
                    setShowBasicAuthFieldErrors(false);
                    setAuthSelectionSource('manual');
                  }}
                  disabled={authorizationScheme !== 'BASIC' || savedSecretKeys.length === 0}
                >
                  {savedSecretKeys.length > 0 ? (
                    usernameSecretOptions.map((key) => (
                      <option key={`basic-user-${key}`} value={key}>
                        {key}
                      </option>
                    ))
                  ) : (
                    <option value="">Sin variables privadas</option>
                  )}
                </select>
              </label>

              <label className={`field compact-field ${showBasicAuthFieldErrors && authorizationScheme === 'BASIC' ? 'auth-field-error' : ''}`}>
                <span>Password</span>
                <select
                  value={basicAuthPasswordSecretKey}
                  onChange={(event) => {
                    setBasicAuthPasswordSecretKey(event.target.value);
                    setShowBasicAuthFieldErrors(false);
                    setAuthSelectionSource('manual');
                  }}
                  disabled={authorizationScheme !== 'BASIC' || savedSecretKeys.length === 0}
                >
                  {savedSecretKeys.length > 0 ? (
                    passwordSecretOptions.map((key) => (
                      <option key={`basic-pass-${key}`} value={key}>
                        {key}
                      </option>
                    ))
                  ) : (
                    <option value="">Sin variables privadas</option>
                  )}
                </select>
              </label>
            </>
          ) : null}

          {method !== 'GET' ? (
            <label className="field compact-field">
              <span>Modo body</span>
              <select value={bodyMode} onChange={(event) => setBodyMode(event.target.value as BodyMode)}>
                <option value="RAW">RAW</option>
                <option value="JSON">JSON</option>
              </select>
            </label>
          ) : null}

          {method === 'GET' ? (
            <div className="field stretch-full endpoint-config-panel">
              <span>Endpoints</span>
              {renderEndpointListToggle()}
              <div className="get-tuples-list" ref={endpointListRef}>
                {getEndpointTuples.map((endpointTuple, index) => {
                  if (isEndpointListCollapsed && index < getEndpointTuples.length - 1) {
                    return null;
                  }

                  const tupleId = getEndpointTupleIds[index] ?? '';
                  const tupleRuntimeParams = tupleId
                    ? (endpointRuntimeParamsByTupleId[tupleId] ?? pathParamValues[endpointTuple] ?? {})
                    : (pathParamValues[endpointTuple] ?? {});
                  const tupleTemplateParams = extractEndpointRuntimeParams(endpointTuple).filter((param) => param.kind === 'template');

                  return (
                  <div key={`get-tuple-${index}`} className="get-tuple-row" data-tuple-index={index}>
                    <div className="endpoint-input-row">
                      <input
                        type="url"
                        value={endpointTuple}
                        onFocus={() => {
                          const tupleId = getEndpointTupleIds[index] ?? `get-${index}`;
                          endpointTupleEditSnapshotRef.current[tupleId] = endpointTuple; 
                          setFocusedGetEndpointIndex(index);
                          setSelectedGetEndpointIndex(index);
                        }}
                        onBlur={() => {
                          setFocusedGetEndpointIndex((current) => (current === index ? null : current));
                          syncEndpointTupleParamState(index, 'GET');
                        }}
                        onChange={(event) => updateGetEndpointTuple(index, event.target.value)}
                        placeholder="https://api.tu-servicio.com/recurso"
                      />
                      <button
                        type="button"
                        className={`favorite-toggle-button ${isFavoriteEndpoint(endpointTuple, 'GET') ? 'favorite-toggle-button-active' : ''}`}
                        onClick={() => toggleFavoriteEndpoint(endpointTuple, 'GET')}
                        title={isFavoriteEndpoint(endpointTuple, 'GET') ? 'Quitar de favoritos' : 'Anadir a favoritos'}
                        aria-label={isFavoriteEndpoint(endpointTuple, 'GET') ? 'Quitar de favoritos' : 'Anadir a favoritos'}
                      >
                        {isFavoriteEndpoint(endpointTuple, 'GET') ? '★' : '☆'}
                      </button>
                    </div>
                    {renderEndpointMatches(
                      getEndpointMatches,
                      endpointTuple,
                      'GET',
                      focusedGetEndpointIndex === index && !Boolean(hideGetEndpointMatchesByIndex[index]),
                      index,
                    )}
                    {extractEndpointRuntimeParams(endpointTuple).length > 0 && (
                      <div className="path-params-row">
                        {extractEndpointRuntimeParams(endpointTuple).map((param) => (
                          <label key={`path-param-get-${index}-${param.kind}-${param.name}`} className="path-param-field">
                            <span className="path-param-label">{param.kind === 'path' ? `:${param.name}` : `{{${param.name}}}`}</span>
                            <input
                              type="text"
                              className="path-param-input"
                              placeholder={param.kind === 'path' ? `Valor para :${param.name}` : `Valor para {{${param.name}}}`}
                              value={tupleRuntimeParams[param.name] ?? ''}
                              onChange={(e) => {
                                const nextValue = e.target.value;
                                if (tupleId) {
                                  applyRuntimeParamValueChange(tupleId, endpointTuple, param.name, nextValue);
                                  return;
                                }

                                applyRuntimeParamValueChange(null, endpointTuple, param.name, nextValue);
                              }}
                            />
                          </label>
                        ))}
                      </div>
                    )}
                    <div className="get-tuple-actions">
                      <button type="button" className="ghost-button" onClick={() => setSelectedGetEndpointIndex(index)}>
                        {selectedGetEndpointIndex === index ? 'Tupla activa' : 'Activar'}
                      </button>
                      <button type="button" className="ghost-button" onClick={() => removeGetEndpointTuple(index)} disabled={getEndpointTuples.length === 1}>
                        Eliminar
                      </button>
                      {tupleTemplateParams.length > 0 ? (
                        <button type="button" className="ghost-button" onClick={() => openGetEndpointParamGroupDialog(index)}>
                          Anadir grupo de parametros
                        </button>
                      ) : null}
                    </div>
                  </div>
                );})}
              </div>
              <button type="button" className="secondary-button" onClick={addGetEndpointTuple}>+ Agregar endpoint GET</button>
            </div>
          ) : (
            <div className="field stretch-full endpoint-config-panel">
              <span>Endpoints</span>
              {renderEndpointListToggle()}
              <div className="get-tuples-list" ref={endpointListRef}>
                {postEndpointTuples.map((endpointTuple, index) => {
                  if (isEndpointListCollapsed && index < postEndpointTuples.length - 1) {
                    return null;
                  }

                  const tupleId = postEndpointTupleIds[index] ?? '';
                  const tupleRuntimeParams = tupleId
                    ? (endpointRuntimeParamsByTupleId[tupleId] ?? pathParamValues[endpointTuple] ?? {})
                    : (pathParamValues[endpointTuple] ?? {});
                  const tupleTemplateParams = extractEndpointRuntimeParams(endpointTuple).filter((param) => param.kind === 'template');

                  return (
                  <div key={`post-tuple-${index}`} className="get-tuple-row" data-tuple-index={index}>
                    <div className="endpoint-input-row">
                      <input
                        type="url"
                        value={endpointTuple}
                        onFocus={() => {
                          const tupleId = postEndpointTupleIds[index] ?? `post-${index}`;
                          endpointTupleEditSnapshotRef.current[tupleId] = endpointTuple;
                          setFocusedPostEndpointIndex(index);
                          setSelectedPostEndpointIndex(index);
                        }}
                        onBlur={() => {
                          setFocusedPostEndpointIndex((current) => (current === index ? null : current));
                          syncEndpointTupleParamState(index, 'POST');
                        }}
                        onChange={(event) => {
                          setSelectedPostEndpointIndex(index);
                          updatePostEndpoint(event.target.value);
                        }}
                        placeholder="https://api.tu-servicio.com/messages"
                      />
                      <button
                        type="button"
                        className={`favorite-toggle-button ${isFavoriteEndpoint(endpointTuple, 'POST') ? 'favorite-toggle-button-active' : ''}`}
                        onClick={() => toggleFavoriteEndpoint(endpointTuple, 'POST', index)}
                        title={isFavoriteEndpoint(endpointTuple, 'POST') ? 'Quitar de favoritos' : 'Anadir a favoritos'}
                        aria-label={isFavoriteEndpoint(endpointTuple, 'POST') ? 'Quitar de favoritos' : 'Anadir a favoritos'}
                      >
                        {isFavoriteEndpoint(endpointTuple, 'POST') ? '★' : '☆'}
                      </button>
                    </div>
                    {renderEndpointMatches(
                      postEndpointMatches,
                      endpointTuple,
                      'POST',
                      focusedPostEndpointIndex === index && !Boolean(hidePostEndpointMatchesByIndex[index]),
                      index,
                    )}
                    {extractEndpointRuntimeParams(endpointTuple).length > 0 && (
                      <div className="path-params-row">
                        {extractEndpointRuntimeParams(endpointTuple).map((param) => (
                          <label key={`path-param-post-${index}-${param.kind}-${param.name}`} className="path-param-field">
                            <span className="path-param-label">{param.kind === 'path' ? `:${param.name}` : `{{${param.name}}}`}</span>
                            <input
                              type="text"
                              className="path-param-input"
                              placeholder={param.kind === 'path' ? `Valor para :${param.name}` : `Valor para {{${param.name}}}`}
                              value={tupleRuntimeParams[param.name] ?? ''}
                              onChange={(e) => {
                                const nextValue = e.target.value;
                                if (tupleId) {
                                  applyRuntimeParamValueChange(tupleId, endpointTuple, param.name, nextValue);
                                  return;
                                }

                                applyRuntimeParamValueChange(null, endpointTuple, param.name, nextValue);
                              }}
                            />
                          </label>
                        ))}
                      </div>
                    )}
                    <div className="get-tuple-actions">
                      <button type="button" className="ghost-button" onClick={() => setSelectedPostEndpointIndex(index)}>
                        {selectedPostEndpointIndex === index ? 'Tupla activa' : 'Activar'}
                      </button>
                      <button type="button" className="ghost-button" onClick={() => removePostEndpointTuple(index)} disabled={postEndpointTuples.length === 1}>
                        Eliminar
                      </button>
                      {tupleTemplateParams.length > 0 ? (
                        <button type="button" className="ghost-button" onClick={() => openEndpointParamGroupDialog(index)}>
                          Anadir grupo de parametros
                        </button>
                      ) : null}
                    </div>
                  </div>
                );})}
              </div>
              <button type="button" className="secondary-button" onClick={addPostEndpointTuple}>+ Agregar endpoint POST</button>
            </div>
          )}

          <div className="field stretch-full endpoint-composer-panel endpoint-composer-panel-compact" ref={composerPanelRef}>
            <span>Constructor de Endpoint</span>
            <div className="endpoint-composer-inputs">
              <div className="endpoint-composer-grid">
                <label className="field endpoint-composer-item">
                  <span>Endpoint base</span>
                  <div className="endpoint-input-row">
                    <input
                      type="text"
                      value={baseEndpoint}
                      onFocus={() => setIsBaseEndpointFocused(true)}
                      onBlur={() => {
                        setIsBaseEndpointFocused(false);
                        setActiveBaseEndpointMatchIndex(-1);
                      }}
                      onChange={(event) => updateBaseEndpoint(event.target.value)}
                      onKeyDown={handleBaseEndpointKeyDown}
                      placeholder="https://host/servicio-base"
                    />
                    <button
                      type="button"
                      className={`favorite-toggle-button ${isFavoriteBaseEndpoint(baseEndpoint) ? 'favorite-toggle-button-active' : ''}`}
                      onClick={() => toggleFavoriteBaseEndpoint(baseEndpoint)}
                      title={isFavoriteBaseEndpoint(baseEndpoint) ? 'Quitar endpoint base de favoritos' : 'Anadir endpoint base a favoritos'}
                      aria-label={isFavoriteBaseEndpoint(baseEndpoint) ? 'Quitar endpoint base de favoritos' : 'Anadir endpoint base a favoritos'}
                    >
                      {isFavoriteBaseEndpoint(baseEndpoint) ? '★' : '☆'}
                    </button>
                  </div>
                </label>

                <label className="field endpoint-composer-item">
                  <span>Comando</span>
                  <div className="endpoint-input-row">
                    <input
                      type="text"
                      value={commandEndpoint}
                      onFocus={() => setIsCommandEndpointFocused(true)}
                      onBlur={() => {
                        setIsCommandEndpointFocused(false);
                        setActiveCommandMatchIndex(-1);
                      }}
                      onChange={(event) => updateCommandEndpoint(event.target.value)}
                      onKeyDown={handleCommandEndpointKeyDown}
                      placeholder="/v2/example"
                    />
                    <button
                      type="button"
                      className={`favorite-toggle-button ${isFavoriteCommand(commandEndpoint, method) ? 'favorite-toggle-button-active' : ''}`}
                      onClick={() => toggleFavoriteCommand(commandEndpoint, method)}
                      title={isFavoriteCommand(commandEndpoint, method) ? 'Quitar comando de favoritos' : 'Anadir comando a favoritos'}
                      aria-label={isFavoriteCommand(commandEndpoint, method) ? 'Quitar comando de favoritos' : 'Anadir comando a favoritos'}
                    >
                      {isFavoriteCommand(commandEndpoint, method) ? '★' : '☆'}
                    </button>
                  </div>
                </label>
              </div>
            </div>

            {!isComposerSuggestionsVisible ? (
              <>
                {showFavoriteCommandsListInComposer ? (
                  <div className="field stretch-full favorite-commands-selector-panel">
                    <button
                      type="button"
                      className="ghost-button favorite-commands-disclosure-button"
                      onClick={() => setShowFavoriteCommandsSelector((current) => !current)}
                      aria-expanded={showFavoriteCommandsSelector}
                    >
                      {showFavoriteCommandsSelector
                        ? `Ocultar comandos favoritos (${contextualFavoriteCommands.length})`
                        : `Comandos favoritos para anadir (${contextualFavoriteCommands.length})`}
                      {selectedFavoriteCommandIdsOrdered.length > 0 ? ` - seleccionados: ${selectedFavoriteCommandIdsOrdered.length}` : ''}
                    </button>
                    {showFavoriteCommandsSelector ? renderFavoriteCommandsSelection() : null}
                  </div>
                ) : null}

                {hasComposerTemplateParams ? (
                  <div className="action-row">
                    <label className="field checkbox-field compact-checkbox-field">
                      <input
                        type="checkbox"
                        checked={autoRenameDuplicateParams}
                        onChange={(event) => setAutoRenameDuplicateParams(event.target.checked)}
                      />
                      <span>{t('add new params')}</span>
                      <span
                        className="help-tooltip"
                        title={t('Cuando está activo, si un endpoint nuevo reutiliza nombres de parámetro ya usados en otros endpoints, se generan variantes del tipo {{param}} > {{param1}} > {{param2}} para que cada tupla conserve sus valores propios sin sustituirse entre sí.')}
                      >
                        ?
                      </span>
                    </label>
                    <button type="button" className="secondary-button" onClick={() => applyComposedEndpointsToCurrentMethod('add')} disabled={!canApplyComposedEndpoints}>
                      Anadir a endpoint
                    </button>
                    <button type="button" className="ghost-button" onClick={() => applyComposedEndpointsToCurrentMethod('replace')} disabled={!canApplyComposedEndpoints}>
                      Sustituir endpoint(s)
                    </button>
                  </div>
                ) : (
                  <div className="action-row">
                    <button type="button" className="secondary-button" onClick={() => applyComposedEndpointsToCurrentMethod('add')} disabled={!canApplyComposedEndpoints}>
                      Anadir a endpoint
                    </button>
                    <button type="button" className="ghost-button" onClick={() => applyComposedEndpointsToCurrentMethod('replace')} disabled={!canApplyComposedEndpoints}>
                      Sustituir endpoint(s)
                    </button>
                  </div>
                )}
              </>
            ) : null}
          </div>

          {renderComposerMatchesPanel()}

          {interfaceMode === 'advanced' ? (
            <>
              <label className="field compact-field">
                <span>Timeout por solicitud (ms)</span>
                <input
                  type="number"
                  min={1000}
                  max={120000}
                  step={500}
                  value={timeoutMs}
                  onChange={(event) => {
                    const parsed = Number(event.target.value);
                    if (Number.isInteger(parsed) && parsed >= 1000 && parsed <= 120000) {
                      setTimeoutMs(parsed);
                    }
                  }}
                />
              </label>

              <label className="field checkbox-field compact-checkbox-field">
                <input type="checkbox" checked={allowInsecureTls} onChange={(event) => setAllowInsecureTls(event.target.checked)} />
                <span>Permitir TLS autofirmado (solo pruebas)</span>
              </label>

              <label className="field compact-field">
                <span>Delay entre filas (ms)</span>
                <input type="number" min={0} step={100} value={delayMs} onChange={(event) => setDelayMs(Number(event.target.value) || 0)} />
              </label>
            </>
          ) : null}

          {method !== 'GET' ? (
            <>
              <div className="field stretch-row">
                <span>Archivo Excel o CSV</span>
                <div className="import-file-picker">
                  <button type="button" className="ghost-button" onClick={() => fileImportInputRef.current?.click()}>
                    Seleccionar archivo
                  </button>
                  <span className="import-file-name" aria-live="polite">
                    {fileName && rows.length > 0
                      ? `${fileName} (${rows.length} fila(s))`
                      : 'Sin archivo importado'}
                  </span>
                  <input
                    ref={fileImportInputRef}
                    className="visually-hidden"
                    type="file"
                    accept=".xlsx,.xls,.csv,text/csv,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                    onChange={handleFileImport}
                    aria-hidden="true"
                    tabIndex={-1}
                  />
                </div>
              </div>

              {bodyMode === 'RAW' ? (
                <label className="field stretch stretch-full">
                  <span>Body RAW manual</span>
                  <textarea
                    value={
                      method === 'POST' && composerDraftRawBody !== null
                        ? composerDraftRawBody
                        : (method === 'POST' && selectedPostEndpointTupleId ? (endpointRawBodiesByTupleId[selectedPostEndpointTupleId] ?? '') : rawBodyText)
                    }
                    onChange={(event) => {
                      if (method === 'POST' && composerDraftRawBody !== null) {
                        setComposerDraftRawBody(event.target.value);
                      } else if (method === 'POST' && selectedPostEndpointTupleId) {
                        setEndpointRawBodiesByTupleId((prev) => ({
                          ...prev,
                          [selectedPostEndpointTupleId]: event.target.value,
                        }));
                      } else {
                        setRawBodyText(event.target.value);
                      }
                    }}
                    rows={5}
                    spellCheck={false}
                    placeholder="Si lo dejas vacio, se seguira usando el RAW construido desde Excel/CSV. Puedes usar placeholders como {{col1}}."
                  />
                </label>
              ) : null}

              {interfaceMode === 'advanced' ? (
                <>
                  <label className="field compact-field">
                    <span>Separador RAW</span>
                    <input
                      value={rawDelimiter}
                      onChange={(event) => setRawDelimiter(event.target.value)}
                      placeholder="Opcional. Vacio = sin separador"
                      disabled={bodyMode !== 'RAW'}
                    />
                  </label>

                  <label className="field checkbox-field compact-checkbox-field">
                    <input type="checkbox" checked={firstRowAsHeaders} onChange={(event) => setFirstRowAsHeaders(event.target.checked)} />
                    <span>Usar primera fila como nombres de campo</span>
                  </label>
                </>
              ) : null}
            </>
          ) : null}

          {interfaceMode === 'advanced' ? (
            <label className="field checkbox-field">
              <input type="checkbox" checked={stopOnError} onChange={(event) => setStopOnError(event.target.checked)} />
              <span>Detener el lote al primer error</span>
            </label>
          ) : null}

          {interfaceMode === 'advanced' && method !== 'GET' && bodyMode !== 'RAW' ? (
            <>
              <label className="field stretch">
                <span>Headers JSON</span>
                <textarea
                  value={headersText}
                  onChange={(event) => setHeadersText(event.target.value)}
                  rows={7}
                  spellCheck={false}
                />
              </label>

              <label className="field stretch">
                <span>Query params JSON</span>
                <textarea
                  value={queryText}
                  onChange={(event) => setQueryText(event.target.value)}
                  rows={7}
                  spellCheck={false}
                />
              </label>
            </>
          ) : null}

          {method !== 'GET' && bodyMode !== 'RAW' ? (
            <label className="field stretch stretch-full">
              <span>Body template JSON</span>
              <textarea value={bodyTemplateText} onChange={(event) => setBodyTemplateText(event.target.value)} rows={10} spellCheck={false} />
            </label>
          ) : null}
        </section>

        {method !== 'GET' ? (
          <section className="panel import-panel">
            <div className="panel-header">
              <h2>Importacion y recorrido por filas</h2>
              <div className="action-row">
                <span>{rows.length} filas importadas</span>
                <button
                  type="button"
                  className="ghost-button"
                  onClick={() => setShowImportPanel((current) => !current)}
                  aria-expanded={showImportPanel}
                >
                  {showImportPanel ? 'Ocultar' : 'Expandir'}
                </button>
              </div>
            </div>

            {showImportPanel ? (
              <>
                {importErrors.length > 0 ? (
                  <div className="import-error-box">
                    <strong>Errores o avisos de importacion</strong>
                    <ul className="flat-list">
                      {importErrors.map((error) => (
                        <li key={error}>{error}</li>
                      ))}
                    </ul>
                  </div>
                ) : (
                  <p className="muted">Sin errores de importacion.</p>
                )}

                {rows.length > 0 ? (
                  <>
                    <div className="slider-actions">
                      <button type="button" className="ghost-button" onClick={() => setSelectedRowIndex((current) => Math.max(0, current - 1))} disabled={selectedRowIndex === 0}>
                        Fila anterior
                      </button>
                      <span>
                        {selectedRowIndex + 1} / {rows.length}
                      </span>
                      <button type="button" className="ghost-button" onClick={() => setSelectedRowIndex((current) => Math.min(rows.length - 1, current + 1))} disabled={selectedRowIndex === rows.length - 1}>
                        Fila siguiente
                      </button>
                    </div>

                    <div className="row-slider" ref={sliderRef}>
                      {rows.map((row, index) => (
                        <article key={`import-row-${row.rowNumber}`} className={`row-card ${index === selectedRowIndex ? 'row-card-active' : ''}`} data-row-card={index} onClick={() => setSelectedRowIndex(index)}>
                          <header>
                            <strong>Fila {row.rowNumber}</strong>
                            <span>{row.cells.length} valor(es)</span>
                          </header>
                          <pre>{formatJson(row.cells)}</pre>
                          <div className="row-card-body">
                            <span>RAW body</span>
                            <pre>{buildRawBody(row.cells, rawDelimiter)}</pre>
                          </div>
                        </article>
                      ))}
                    </div>
                  </>
                ) : (
                  <p className="muted">Todavia no hay filas importadas para recorrer.</p>
                )}
              </>
            ) : (
              <p className="muted">Panel colapsado. Pulsa "Expandir" para ver las filas importadas.</p>
            )}
          </section>
        ) : null}

        {method !== 'GET' ? (
          <section className="split-layout split-layout-top">
            <article className="panel preview-panel">
              <div className="panel-header">
                <h2>Preview</h2>
                <div className="action-row">
                  <span>{previewRow ? `Fila ${previewRow.rowNumber}` : 'Sin datos'}</span>
                  <button
                    type="button"
                    className="ghost-button"
                    onClick={() => setShowPreviewPanel((current) => !current)}
                    aria-expanded={showPreviewPanel}
                  >
                    {showPreviewPanel ? 'Ocultar' : 'Expandir'}
                  </button>
                </div>
              </div>
              {showPreviewPanel ? (
                <>
                  <div className="preview-block">
                    <h3>Tupla importada</h3>
                    <pre>{previewRow ? formatJson(previewRow.cells) : 'Sin fila seleccionada.'}</pre>
                  </div>
                  <div className="preview-block">
                    <h3>Body resultante</h3>
                    <pre>
                      {previewState.error
                        ? previewState.error
                        : previewState.payload?.body !== undefined
                          ? typeof previewState.payload.body === 'string'
                            ? previewState.payload.body
                            : formatJson(previewState.payload.body)
                          : 'GET no envia body.'}
                    </pre>
                  </div>
                  <div className="preview-block">
                    <h3>RAW construido</h3>
                    <pre>{previewRawBody || 'Sin fila seleccionada.'}</pre>
                  </div>
                </>
              ) : (
                <p className="muted">Panel colapsado. Pulsa "Expandir" para ver la preview de la fila seleccionada.</p>
              )}
            </article>
          </section>
        ) : null}

        <section className={`panel preview-panel preflight-panel preflight-panel-${preflightStatus.tone}`} aria-live="polite">
          <div className="panel-header">
            <h2>Validacion previa</h2>
            <span className={`preflight-pill preflight-pill-${preflightStatus.tone}`}>
              <strong aria-hidden="true">{preflightStatus.tone === 'success' ? '●' : preflightStatus.tone === 'warning' ? '▲' : '✖'}</strong>
              {preflightStatus.label}
            </span>
          </div>
          <p className="muted">{preflightStatus.helperText}</p>
          {preflightStatus.blockingIssues.length > 0 ? (
            <div className="import-error-box">
              <strong>Corrige estos puntos antes de enviar</strong>
              <ul className="flat-list">
                {preflightStatus.blockingIssues.map((issue) => (
                  <li key={issue}>{issue}</li>
                ))}
              </ul>
            </div>
          ) : null}
          {preflightStatus.warningIssues.length > 0 ? (
            <div className="import-warning-box">
              <strong>Avisos detectados</strong>
              <ul className="flat-list">
                {preflightStatus.warningIssues.map((issue) => (
                  <li key={issue}>{issue}</li>
                ))}
              </ul>
            </div>
          ) : null}
        </section>

        <section className="panel action-panel">
          <div>
            <h2>Envio Mensajeria</h2>
            <p>
              {method === 'GET'
                ? `${getEndpointTuples.filter((item) => item.trim() !== '').length} endpoint(s) GET listos para ejecutar.`
                : `${postEndpointTuples.filter((item) => item.trim() !== '').length} endpoint(s) ${method} listos para ejecutar.`}
            </p>
            <p>
              {method === 'GET'
                ? null
                : rows.length > 0
                  ? `${rows.length} filas disponibles. Variables detectadas: ${expectedVariables.join(', ') || 'ninguna'}.`
                  : bodyMode === 'RAW'
                    ? `Sin CSV: se enviara una solicitud ${method} usando Body RAW manual${resolveRawBodyForEndpoint(selectedPostEndpoint).trim() ? '.' : ' vacio.'}`
                    : 'Carga un Excel o CSV para validar columnas y preparar el lote.'}
            </p>
          </div>

          <div className="action-row">
            {showFavoriteRequestsSection ? (
              <button type="button" className="ghost-button" onClick={saveCurrentRequestAsFavorite}>
                Guardar peticion completa en favoritos
              </button>
            ) : null}
            {method === 'GET' ? (
              <>
                <label className="field compact-field">
                  <span>Endpoint activo</span>
                  <select value={selectedGetEndpointIndex} onChange={(event) => setSelectedGetEndpointIndex(Number(event.target.value))} disabled={getEndpointTuples.length === 0 || isSending}>
                    {getEndpointTuples.map((endpointTuple, index) => (
                      <option key={`get-endpoint-${index}`} value={index}>
                        GET {index + 1}: {endpointTuple || '(vacio)'}
                      </option>
                    ))}
                  </select>
                </label>

                <button
                  type="button"
                  className="secondary-button"
                  disabled={getEndpointTuples.filter((item) => item.trim() !== '').length === 0 || isSending}
                  onClick={requestSendActiveGet}
                >
                  Enviar GET activo
                </button>

                <button
                  type="button"
                  className="primary-button"
                  disabled={getEndpointTuples.filter((item) => item.trim() !== '').length === 0 || isSending}
                  onClick={requestSendGetBatch}
                >
                  Enviar lote GET
                </button>
              </>
            ) : (
              <>
                <label className="field compact-field">
                  <span>Endpoint {method} activo</span>
                  <select value={selectedPostEndpointIndex} onChange={(event) => setSelectedPostEndpointIndex(Number(event.target.value))} disabled={postEndpointTuples.length === 0 || isSending}>
                    {postEndpointTuples.map((endpointTuple, index) => (
                      <option key={`post-endpoint-${index}`} value={index}>
                        {method} {index + 1}: {endpointTuple || '(vacio)'}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="field compact-field">
                  <span>Fila de prueba</span>
                  <select value={selectedRowIndex} onChange={(event) => setSelectedRowIndex(Number(event.target.value))} disabled={rows.length === 0 || isSending}>
                    {rows.map((row, index) => (
                      <option key={`row-${row.rowNumber}`} value={index}>
                        Fila {row.rowNumber}
                      </option>
                    ))}
                  </select>
                </label>

                <button
                  type="button"
                  className="secondary-button"
                  disabled={isSending || !selectedPostEndpoint.trim()}
                  onClick={requestSendCurrentRow}
                >
                  Enviar fila actual
                </button>

                <button
                  type="button"
                  className="primary-button"
                  disabled={isSending || postEndpointTuples.filter((item) => item.trim() !== '').length === 0}
                  onClick={requestSendBatch}
                >
                  Enviar lote completo
                </button>
              </>
            )}

            <button type="button" className="ghost-button" disabled={!isSending} onClick={() => {
              stopRequestedRef.current = true;
            }}>
              Detener despues de la actual
            </button>
          </div>
        </section>

        <section className="panel results-panel" ref={resultsPanelRef}>
          <div className="panel-header">
            <h2>Resultados detallados</h2>
            <span>{appLanguage === 'en' ? `${results.length} recorded response(s)` : `${results.length} respuestas registradas`}</span>
            <button type="button" className="ghost-button" onClick={() => void copyAllResultsToClipboard()} disabled={results.length === 0}>
              Copiar todo
            </button>
          </div>

          {dispatchErrors.length > 0 ? (
            <div className="import-error-box">
              <strong>Errores detectados en el envio</strong>
              <ul className="flat-list">
                {dispatchErrors.map((error) => (
                  <li key={error}>{error}</li>
                ))}
              </ul>
            </div>
          ) : null}

          {results.length === 0 ? (
            <p className="muted">Todavia no se han ejecutado solicitudes.</p>
          ) : (
            <div className="results-table">
              {method === 'GET'
                ? groupedGetResults.map((group) => (
                    <div key={`group-${group.endpoint}`} className="preview-block">
                      <h3>Endpoint: {group.endpoint}</h3>
                      {group.items.map((result) => {
                        const responseText = getResponseDetailsText(result);
                        const responseLineCount = countTextLines(responseText);
                        const responseKey = `get-response-${group.endpoint}-${result.row.rowNumber}`;
                        const isExpanded = Boolean(expandedGetResponsesByKey[responseKey]);
                        const shouldTruncate = responseLineCount > MAX_RESPONSE_PREVIEW_LINES;
                        const visibleResponseText = shouldTruncate && !isExpanded
                          ? `${trimTextToLines(responseText, MAX_RESPONSE_PREVIEW_LINES)}\n...`
                          : responseText;

                        const associatedCommand = resolveFavoriteCommandForResult(result);
                        const responseContext = buildPostResponseContext(result);
                        const postResponseExecution = associatedCommand?.postResponseScript?.trim()
                          ? executePostResponseScript(associatedCommand.postResponseScript, responseContext)
                          : null;

                        return (
                          <details
                            key={`result-${group.endpoint}-${result.rowNumber}`}
                            className={`result-card result-${getResultTone(result)}`}
                            data-result-details-key={`result-${group.endpoint}-${result.rowNumber}`}
                            open={Boolean(expandedResultDetailsByKey[`result-${group.endpoint}-${result.rowNumber}`])}
                            onToggle={handleResultDetailsToggle}
                            onContextMenu={openResultDetailsContextMenu}
                          >
                            <summary className="result-summary">
                              <div className="result-meta">
                                <strong>GET {result.row.rowNumber}</strong>
                                <span>{result.method}</span>
                                <span className="result-http-status">
                                  {result.status} {result.statusText}
                                  <span
                                    className="result-status-help"
                                    title={getHttpStatusUserHint(result.status, result.statusText)}
                                    aria-label={getHttpStatusUserHint(result.status, result.statusText)}
                                  >
                                    ?
                                  </span>
                                </span>
                                <span>{result.durationMs} ms</span>
                              </div>
                              <span
                                className={`result-state-dot result-state-dot-${getResultTone(result)}`}
                                aria-label={getResultTone(result) === 'ok' ? 'Resultado correcto' : getResultTone(result) === 'warn' ? 'Resultado con redireccion o advertencia' : 'Resultado con error'}
                                title={getResultTone(result) === 'ok' ? 'Resultado correcto' : getResultTone(result) === 'warn' ? 'Resultado con redireccion o advertencia' : 'Resultado con error'}
                              />
                            </summary>

                            {renderResultVisualSummary(result)}

                            {associatedCommand ? (
                              <div className="post-response-script-panel">
                                <div className="post-response-script-header">
                                  <strong>Post-respuesta ({associatedCommand.command})</strong>
                                  <div className="action-row">
                                    <button
                                      type="button"
                                      className="ghost-button"
                                      onClick={() => generateSampleScriptForCommand(associatedCommand, responseContext)}
                                    >
                                      {appLanguage === 'en' ? 'Generate sample script' : 'Generar sample script'}
                                    </button>
                                    {associatedCommand.postResponseScript?.trim() ? (
                                      <button
                                        type="button"
                                        className="ghost-button"
                                        onClick={() => editActiveScriptForCommand(associatedCommand, responseContext)}
                                      >
                                        {appLanguage === 'en' ? 'Edit active script' : 'Editar script activo'}
                                      </button>
                                    ) : null}
                                  </div>
                                </div>
                                {postResponseExecution ? (
                                  postResponseExecution.error ? (
                                    <p className="result-error-hint">Script error: {postResponseExecution.error}</p>
                                  ) : (
                                    <>
                                      {isEmptyScriptOutput(postResponseExecution.output) && hasMeaningfulResponseBody(result.responseBody) ? (
                                        <div className="script-mismatch-hint">
                                          <p className="muted-small">
                                            {appLanguage === 'en'
                                              ? 'The active script returned no rows, but this response does contain data. The script may not match this endpoint response.'
                                              : 'El script activo no ha devuelto filas, pero esta respuesta sí contiene datos. Es posible que el script no esté adaptado a la respuesta de este endpoint.'}
                                          </p>
                                          <button
                                            type="button"
                                            className="secondary-button"
                                            onClick={() => generateSampleScriptForCommand(associatedCommand, responseContext)}
                                          >
                                            {appLanguage === 'en' ? 'Regenerate sample script' : 'Regenerar sample script'}
                                          </button>
                                        </div>
                                      ) : null}
                                      {renderPostResponseOutput(postResponseExecution.output, associatedCommand.id)}
                                    </>
                                  )
                                ) : (
                                  <p className="muted-small">Este comando no tiene script post-respuesta. Puedes generar un sample o editarlo en Favoritos.</p>
                                )}
                              </div>
                            ) : (() => {
                              const hasBody = result.responseBody !== null && result.responseBody !== undefined && result.responseBody !== '';
                              if (!hasBody) return null;
                              return (
                                <div className="post-response-script-panel">
                                  <div className="post-response-script-header">
                                    <strong>Visualización de respuesta</strong>
                                    <div className="action-row">
                                      <button
                                        type="button"
                                        className="ghost-button"
                                        onClick={() => {
                                          // Try to find a matching favorite command for this result
                                          const matchedCommand = resolveFavoriteCommandForResult(result);
                                          if (matchedCommand) {
                                            generateSampleScriptForCommand(matchedCommand, responseContext);
                                            return;
                                          }
                                          // No favorite found: open dialog but warn the user the script won't be saved
                                          setStatusMessage('Este endpoint no está guardado como favorito. Guárdalo primero para poder asociar el script.');
                                        }}
                                      >
                                        Generar script de visualización
                                      </button>
                                    </div>
                                  </div>
                                </div>
                              );
                            })()}

                            <div className="result-detail-grid">
                              <div>
                                <h3>Request</h3>
                                <pre>{formatJson(result.requestPreview)}</pre>
                              </div>
                              <div>
                                <h3>Response</h3>
                                <div className="result-response-actions">
                                  {shouldTruncate ? (
                                    <button type="button" className="ghost-button" onClick={() => toggleGetResponseExpanded(responseKey)}>
                                      {isExpanded
                                        ? (appLanguage === 'en' ? 'Show less' : 'Mostrar menos')
                                        : (appLanguage === 'en' ? `Show more (${responseLineCount} lines)` : `Mostrar mas (${responseLineCount} lineas)`)}
                                    </button>
                                  ) : null}
                                  <button
                                    type="button"
                                    className="ghost-button"
                                    onClick={() => {
                                      void copyTextToClipboard(buildResultClipboardText(result)).then((copied) => {
                                        if (copied) {
                                          setStatusMessage('Respuesta copiada al portapapeles.');
                                        } else {
                                          setStatusMessage('No se pudo copiar la respuesta al portapapeles.');
                                        }
                                      });
                                    }}
                                  >
                                    {appLanguage === 'en' ? 'Copy response' : 'Copiar respuesta'}
                                  </button>
                                </div>
                                <pre>{visibleResponseText}</pre>
                              </div>
                            </div>

                            <div className="result-collapse-actions">
                              <button type="button" className="ghost-button" onClick={collapseResultDetails}>
                                {appLanguage === 'en' ? 'Collapse dropdown' : 'Recoger desplegable'}
                              </button>
                            </div>
                          </details>
                        );
                      })}
                    </div>
                  ))
                : results.map((result) => (
                    <details
                      key={`result-${result.rowNumber}`}
                      className={`result-card result-${getResultTone(result)}`}
                      data-result-details-key={`result-${result.requestPreview.url}-${result.rowNumber}`}
                      open={Boolean(expandedResultDetailsByKey[`result-${result.requestPreview.url}-${result.rowNumber}`])}
                      onToggle={handleResultDetailsToggle}
                      onContextMenu={openResultDetailsContextMenu}
                    >
                      <summary className="result-summary">
                        <div className="result-meta">
                          <strong>Fila {result.row.rowNumber}</strong>
                          <span>{result.method}</span>
                          <span className="result-http-status">
                            {result.status} {result.statusText}
                            <span
                              className="result-status-help"
                              title={getHttpStatusUserHint(result.status, result.statusText)}
                              aria-label={getHttpStatusUserHint(result.status, result.statusText)}
                            >
                              ?
                            </span>
                          </span>
                          <span>{result.durationMs} ms</span>
                        </div>
                        <span
                          className={`result-state-dot result-state-dot-${getResultTone(result)}`}
                          aria-label={getResultTone(result) === 'ok' ? 'Resultado correcto' : getResultTone(result) === 'warn' ? 'Resultado con redireccion o advertencia' : 'Resultado con error'}
                          title={getResultTone(result) === 'ok' ? 'Resultado correcto' : getResultTone(result) === 'warn' ? 'Resultado con redireccion o advertencia' : 'Resultado con error'}
                        />
                      </summary>

                      {renderResultVisualSummary(result)}

                      <div className="result-detail-grid">
                        <div>
                          <h3>Request</h3>
                          <pre>{formatJson(result.requestPreview)}</pre>
                        </div>
                        <div>
                          <h3>Response</h3>
                          <pre>
                            {formatJson({
                              finalUrl: result.finalUrl,
                              headers: result.responseHeaders,
                              body: result.responseBody,
                              errorDetail: result.errorDetail,
                              tuple: result.row.cells,
                            })}
                          </pre>
                        </div>
                      </div>

                      <div className="result-collapse-actions">
                        <button type="button" className="ghost-button" onClick={collapseResultDetails}>
                          {appLanguage === 'en' ? 'Collapse dropdown' : 'Recoger desplegable'}
                        </button>
                      </div>
                    </details>
                  ))}
            </div>
          )}
        </section>
          </>
        ) : activeSection === 'history' ? (
          <>
            <section className="panel action-panel">
              <div>
                <h2>Historial de solicitudes</h2>
              </div>

              <div className="action-row">
                <input
                  className="history-search-input"
                  value={historySearch}
                  onChange={(event) => setHistorySearch(event.target.value)}
                  placeholder="Buscar por nombre, URL o estado"
                  aria-label="Buscar en el historial"
                />
                <select value={historyMethodFilter} onChange={(event) => setHistoryMethodFilter(event.target.value as 'ALL' | HttpMethod)} aria-label="Filtrar historial por metodo">
                  <option value="ALL">Todos</option>
                  <option value="GET">GET</option>
                  <option value="POST">POST</option>
                </select>
                <button type="button" className="secondary-button" onClick={() => historyImportInputRef.current?.click()}>
                  Importar JSON
                </button>
                <button type="button" className="primary-button" onClick={exportHistory} disabled={requestHistory.length === 0}>
                  Exportar JSON
                </button>
                <button type="button" className="ghost-button" onClick={clearHistory} disabled={requestHistory.length === 0}>
                  Vaciar historial
                </button>
              </div>
            </section>

            <section className="panel results-panel">
              <div className="panel-header">
                <h2>Consultas registradas</h2>
                <span>{filteredHistory.length} elemento(s)</span>
              </div>

              {filteredHistory.length === 0 ? (
                <p className="muted">Todavia no hay solicitudes guardadas. Ejecuta una consulta o importa una coleccion JSON.</p>
              ) : (
                <div className="history-list">
                  {filteredHistory.map((entry) => (
                    <article key={entry.id} className="history-card">
                      <div className="favorite-match-card favorite-summary-card">
                        <div className="favorite-match-header">
                          <span className="favorite-description-label" title={entry.name}>{entry.name}</span>
                          <div className="chip-row favorite-summary-badges">
                            <span className="chip">{entry.method}</span>
                            {entry.batchSummary ? (
                              <span className="chip">{t('Lote')}</span>
                            ) : null}
                            <span className="chip">{entry.origin === 'collection-import' ? 'Importado' : 'Enviado'}</span>
                          </div>
                        </div>
                        <div className="favorite-match-button favorite-summary-surface">
                          <span className="favorite-match-url">{entry.finalUrl ?? entry.url}</span>
                        </div>
                      </div>
                      {renderHistoryRestParameters(entry.batchSummary?.restParameters ?? entry.restParameters)}

                      <div className="panel-header history-card-header">
                        <p className="muted-small">{formatHistoryDate(entry.sentAt)}</p>

                        <div className="action-row">
                          {!entry.batchSummary ? (
                            <button type="button" className="secondary-button" onClick={() => applyHistoryEntry(entry)}>
                              Cargar en inicio
                            </button>
                          ) : null}
                          {entry.batchSummary && entry.batchSummary.errorCount > 0 ? (
                            <button type="button" className="secondary-button" onClick={() => downloadBatchFailedRowsCsv(entry)}>
                              {t('Descargar CSV de errores')}
                            </button>
                          ) : null}
                          {showFavoriteRequestsSection && !entry.batchSummary ? (
                            <button type="button" className="ghost-button" onClick={() => saveHistoryEntryAsFavorite(entry)}>
                              Guardar favorito
                            </button>
                          ) : null}
                          <button type="button" className="ghost-button" onClick={() => removeHistoryEntry(entry.id)}>
                            Eliminar
                          </button>
                        </div>
                      </div>
                      {entry.batchSummary ? renderBatchEndpointSelector(entry) : null}

                      {entry.batchSummary ? (
                        <>
                          <div className="history-meta-grid">
                            <div className="history-meta-card">
                              <span>{t('Total')}</span>
                              <strong>{entry.batchSummary.totalRequests}</strong>
                            </div>
                            <div className="history-meta-card">
                              <span>{t('Aceptadas')}</span>
                              <strong>{entry.batchSummary.successCount}</strong>
                            </div>
                            <div className="history-meta-card">
                              <span>{t('Errores')}</span>
                              <strong>{entry.batchSummary.errorCount}</strong>
                            </div>
                            <div className="history-meta-card history-meta-card-wide">
                              <span>{t('Archivo origen')}</span>
                              <strong>{entry.batchSummary.sourceFileName || t('Sin archivo cargado')}</strong>
                              {entry.batchSummary.requestsComplete && entry.batchSummary.requests.length > 0 ? (
                                <button type="button" className="ghost-button history-source-download-button" onClick={() => downloadBatchSourceFile(entry)}>
                                  {t('Descargar archivo origen')}
                                </button>
                              ) : (
                                <span className="muted-small">{t('Archivo origen no disponible para descarga.')}</span>
                              )}
                            </div>
                          </div>

                          <div className="result-detail-grid">
                            <div>
                              <h3>Endpoints</h3>
                              <pre>{formatJson(entry.batchSummary.endpoints)}</pre>
                            </div>
                          </div>

                          <details className="history-script-panel">
                            <summary>{`${t('Resultados procesados')} (${entry.batchSummary.requests.length})`}</summary>
                            {renderBatchRequestsExplorer(entry)}
                          </details>
                        </>
                      ) : (
                        <>
                          <div className="history-meta-grid">
                            <div className="history-meta-card">
                              <span>Estado</span>
                              <strong>
                                {entry.status !== undefined
                                  ? `${entry.status}${entry.statusText ? ` ${entry.statusText}` : ''}`
                                  : entry.origin === 'collection-import'
                                    ? 'Importado'
                                    : 'Sin respuesta'}
                              </strong>
                            </div>
                            <div className="history-meta-card">
                              <span>Tiempo</span>
                              <strong>{entry.durationMs !== undefined ? `${entry.durationMs} ms` : '-'}</strong>
                            </div>
                            <div className="history-meta-card history-meta-card-wide">
                              <span>URL</span>
                              <strong>{entry.finalUrl ?? entry.url}</strong>
                            </div>
                          </div>

                          <div className="result-detail-grid">
                            <div>
                              <h3>Request</h3>
                              <pre>
                                {formatJson({
                                  method: entry.method,
                                  url: entry.url,
                                  headers: entry.headers,
                                  query: entry.query,
                                  bodyMode: entry.bodyMode,
                                  body: entry.body,
                                })}
                              </pre>
                            </div>
                            <div>
                              <h3>Contexto guardado</h3>
                              <pre>
                                {formatJson({
                                  origin: entry.origin,
                                  row: entry.row ?? null,
                                  ok: entry.ok ?? null,
                                  errorDetail: entry.errorDetail ?? null,
                                })}
                              </pre>
                            </div>
                          </div>
                        </>
                      )}

                      {entry.scriptOutput !== undefined ? (
                        <details className="history-script-panel">
                          <summary>
                            {appLanguage === 'en'
                              ? `Saved script visualization${entry.scriptCommandLabel ? ` (${entry.scriptCommandLabel})` : ''}`
                              : `${t('Visualización de respuesta')}${entry.scriptCommandLabel ? ` (${entry.scriptCommandLabel})` : ''}`}
                          </summary>
                          {renderPostResponseOutput(entry.scriptOutput, entry.scriptCommandId)}
                        </details>
                      ) : null}
                      {!entry.batchSummary && (entry.responseBody !== undefined || entry.responseHeaders !== undefined) ? (
                        <details className="history-script-panel history-original-response">
                          <summary>{t('Respuesta original')}</summary>
                          <p className="muted-small">
                            {entry.status !== undefined
                              ? `${entry.status}${entry.statusText ? ` ${entry.statusText}` : ''}`
                              : t('Sin respuesta HTTP')}
                          </p>
                          <div className="result-detail-grid">
                            <div>
                              <h3>{t('Cabeceras recibidas')}</h3>
                              <pre>{formatJson(entry.responseHeaders ?? {})}</pre>
                            </div>
                            <div>
                              <h3>{t('Cuerpo recibido')}</h3>
                              <pre>{formatJson(entry.responseBody ?? null)}</pre>
                            </div>
                          </div>
                        </details>
                      ) : null}
                    </article>
                  ))}
                </div>
              )}
            </section>
          </>
        ) : null}

        {activeSection === 'favorites' ? (
          <>
            <section className="panel action-panel">
              <div>
                <h2>Favoritos</h2>
                <p>{appLanguage === 'en' ? 'Manage known reusable endpoints and create new ones manually here.' : 'Gestiona endpoints conocidos reutilizables y crea nuevos manualmente desde aqui.'}</p>
              </div>
              <div className="favorites-actions-grid">
                <button type="button" className="secondary-button" onClick={() => favoriteBaseEndpointsImportInputRef.current?.click()}>
                  Importar endpoints favoritos JSON
                </button>
                <button type="button" className="primary-button" onClick={exportFavoriteBaseEndpoints} disabled={favoriteBaseEndpoints.length === 0 && favoriteEndpoints.length === 0}>
                  Exportar endpoints favoritos JSON
                </button>
                <button type="button" className="secondary-button" onClick={() => favoriteCommandsImportInputRef.current?.click()}>
                  Importar comandos favoritos JSON
                </button>
                <button type="button" className="primary-button" onClick={exportFavoriteCommands} disabled={favoriteCommands.length === 0}>
                  Exportar comandos favoritos JSON
                </button>
                {showFavoriteRequestsSection ? (
                  <>
                    <button type="button" className="secondary-button" onClick={() => favoriteRequestsImportInputRef.current?.click()}>
                      Importar peticiones favoritas JSON
                    </button>
                    <button type="button" className="primary-button" onClick={exportFavoriteRequests} disabled={favoriteRequests.length === 0}>
                      Exportar peticiones favoritas JSON
                    </button>
                  </>
                ) : null}
              </div>

              <div className="favorites-create-stack">
                <div className="favorites-create-dropdown">
                  <button
                    type="button"
                    className="ghost-button favorites-create-toggle"
                    onClick={() => setShowFavoriteBaseCreateForm((current) => !current)}
                    aria-expanded={showFavoriteBaseCreateForm}
                  >
                    <span className={`menu-arrow ${showFavoriteBaseCreateForm ? 'open' : ''}`}>▶</span>
                    Añadir endpoint base manualmente
                  </button>
                  {showFavoriteBaseCreateForm ? (
                    <div className="favorites-create-panel">
                      <div className="favorites-create-grid">
                        <label className="field compact-field">
                          <span>Nombre</span>
                          <input
                            value={favoriteBaseEndpointDraft.name}
                            onChange={(event) => setFavoriteBaseEndpointDraft((current) => ({ ...current, name: event.target.value }))}
                            placeholder="Pedidos base"
                          />
                        </label>
                        <label className="field compact-field">
                          <span>URL base</span>
                          <input
                            value={favoriteBaseEndpointDraft.baseUrl}
                            onChange={(event) => setFavoriteBaseEndpointDraft((current) => ({ ...current, baseUrl: normalizeFavoriteBaseEndpoint(event.target.value) }))}
                            placeholder="https://api.tu-servicio.com"
                          />
                        </label>
                        <label className="field stretch-full">
                          <span>Descripcion</span>
                          <input
                            value={favoriteBaseEndpointDraft.description}
                            onChange={(event) => setFavoriteBaseEndpointDraft((current) => ({ ...current, description: event.target.value }))}
                            placeholder="Aplica a todos los métodos REST"
                          />
                        </label>
                        <label className="field compact-field">
                          <span>Entorno</span>
                          <select
                            value={favoriteBaseEndpointDraft.environment}
                            onChange={(event) => setFavoriteBaseEndpointDraft((current) => ({ ...current, environment: event.target.value as FavoriteEnvironment }))}
                          >
                            <option value="DEV">DEV</option>
                            <option value="PROD">PROD</option>
                            <option value="QA">QA</option>
                          </select>
                        </label>
                      </div>
                      <div className="action-row">
                        <button type="button" className="primary-button" onClick={saveFavoriteBaseEndpointDraft}>
                          Guardar endpoint base
                        </button>
                        <button
                          type="button"
                          className="ghost-button"
                          onClick={() => {
                            setFavoriteBaseEndpointDraft({
                              name: '',
                              baseUrl: '',
                              description: '',
                              environment: favoriteEnvironment,
                            });
                            setShowFavoriteBaseCreateForm(false);
                          }}
                        >
                          Cancelar
                        </button>
                      </div>
                    </div>
                  ) : null}
                </div>

                <div className="favorites-create-dropdown">
                  <button
                    type="button"
                    className="ghost-button favorites-create-toggle"
                    onClick={() => setShowFavoriteCommandCreateForm((current) => !current)}
                    aria-expanded={showFavoriteCommandCreateForm}
                  >
                    <span className={`menu-arrow ${showFavoriteCommandCreateForm ? 'open' : ''}`}>▶</span>
                    Añadir comando manualmente
                  </button>
                  {showFavoriteCommandCreateForm ? (
                    <div className="favorites-create-panel">
                      <div className="favorites-create-grid">
                        <label className="field compact-field">
                          <span>Nombre</span>
                          <input
                            value={favoriteCommandDraft.name}
                            onChange={(event) => setFavoriteCommandDraft((current) => ({ ...current, name: event.target.value }))}
                            placeholder="listar pedidos"
                          />
                        </label>
                        <label className="field compact-field">
                          <span>Comando</span>
                          <input
                            value={favoriteCommandDraft.command}
                            onChange={(event) => setFavoriteCommandDraft((current) => ({ ...current, command: normalizeFavoriteCommand(event.target.value) }))}
                            placeholder="/v2/example"
                          />
                        </label>
                        <label className="field stretch-full">
                          <span>Descripcion</span>
                          <input
                            value={favoriteCommandDraft.description}
                            onChange={(event) => setFavoriteCommandDraft((current) => ({ ...current, description: event.target.value }))}
                            placeholder="GET para pruebas de ejemplo"
                          />
                        </label>
                        <label className="field compact-field">
                          <span>Metodo</span>
                          <select
                            value={favoriteCommandDraft.method}
                            onChange={(event) => setFavoriteCommandDraft((current) => ({ ...current, method: event.target.value as HttpMethod }))}
                          >
                            <option value="GET">GET</option>
                            <option value="POST">POST</option>
                          </select>
                        </label>
                        {favoriteCommandDraft.method === 'POST' ? (
                          <label className="field stretch-full">
                            <span>RAW por defecto</span>
                            <textarea
                              value={favoriteCommandDraft.defaultRawBody}
                              onChange={(event) => setFavoriteCommandDraft((current) => ({ ...current, defaultRawBody: event.target.value }))}
                              rows={4}
                              spellCheck={false}
                              placeholder="RAW inicial para este comando POST"
                            />
                          </label>
                        ) : null}
                        <label className="field stretch-full">
                          <span>Script post-respuesta inicial</span>
                          <textarea
                            value={favoriteCommandDraft.postResponseScript}
                            onChange={(event) => setFavoriteCommandDraft((current) => ({ ...current, postResponseScript: event.target.value }))}
                            rows={4}
                            spellCheck={false}
                            placeholder="return { title: 'custom-table-view', rows: [] };"
                          />
                        </label>
                      </div>
                      <div className="action-row">
                        <button type="button" className="primary-button" onClick={saveFavoriteCommandDraft}>
                          Guardar comando
                        </button>
                        <button
                          type="button"
                          className="ghost-button"
                          onClick={() => {
                            setFavoriteCommandDraft({
                              name: '',
                              command: '',
                              description: '',
                              method,
                              defaultRawBody: '',
                              postResponseScript: '',
                            });
                            setShowFavoriteCommandCreateForm(false);
                          }}
                        >
                          Cancelar
                        </button>
                      </div>
                    </div>
                  ) : null}
                </div>
              </div>
            </section>

            <section className="panel split-layout">
              <div className="favorites-management-filter">
                <div className="favorites-management-filter-row">
                  <label className="field compact-field favorites-management-filter-field">
                    <span>Buscar en endpoints y comandos</span>
                    <input
                      className="history-search-input"
                      value={favoritesManagementSearch}
                      onChange={(event) => setFavoritesManagementSearch(event.target.value)}
                      placeholder="Filtrar por nombre, descripcion, URL, comando o metodo"
                      aria-label="Buscar en gestion de favoritos"
                    />
                  </label>
                  <div className="favorites-filter-groups">
                    {availableFavoriteEnvironments.length > 1 ? (
                      <div className={`chip-row favorites-method-toggle favorites-environment-filter favorites-environment-filter-${dominantFavoriteEnvironment}`} role="group" aria-label="Filtrar endpoints por entorno">
                      <button
                        type="button"
                        className={`chip chip-button ${favoritesManagementEnvironmentFilter === 'ALL' ? 'favorites-method-toggle-active' : ''}`}
                        onClick={() => setFavoritesManagementEnvironmentFilter('ALL')}
                        aria-pressed={favoritesManagementEnvironmentFilter === 'ALL'}
                      >
                        Todos
                      </button>
                      {availableFavoriteEnvironments.map((environment) => (
                        <button
                          key={`favorite-env-filter-${environment}`}
                          type="button"
                          className={`chip chip-button ${favoritesManagementEnvironmentFilter === environment ? 'favorites-method-toggle-active' : ''}`}
                          onClick={() => setFavoritesManagementEnvironmentFilter(environment)}
                          aria-pressed={favoritesManagementEnvironmentFilter === environment}
                        >
                          {environment}
                        </button>
                      ))}
                      </div>
                    ) : null}
                    <div className="chip-row favorites-method-toggle" role="group" aria-label="Filtrar comandos por metodo">
                      <button
                        type="button"
                        className={`chip chip-button ${favoritesManagementCommandMethodFilter === 'ALL' ? 'favorites-method-toggle-active' : ''}`}
                        onClick={() => setFavoritesManagementCommandMethodFilter('ALL')}
                        aria-pressed={favoritesManagementCommandMethodFilter === 'ALL'}
                      >
                        Todos
                      </button>
                      <button
                        type="button"
                        className={`chip chip-button ${favoritesManagementCommandMethodFilter === 'GET' ? 'favorites-method-toggle-active' : ''}`}
                        onClick={() => setFavoritesManagementCommandMethodFilter('GET')}
                        aria-pressed={favoritesManagementCommandMethodFilter === 'GET'}
                      >
                        GET
                      </button>
                      <button
                        type="button"
                        className={`chip chip-button ${favoritesManagementCommandMethodFilter === 'POST' ? 'favorites-method-toggle-active' : ''}`}
                        onClick={() => setFavoritesManagementCommandMethodFilter('POST')}
                        aria-pressed={favoritesManagementCommandMethodFilter === 'POST'}
                      >
                        POST
                      </button>
                    </div>
                  </div>
                </div>
              </div>
              <article className="preview-panel">
                <div className="panel-header">
                  {renderFavoriteListTitle('base', 'Endpoints base favoritos', openFavoriteLists.base || isFilteringFavorites, isFilteringFavorites)}
                  <span>{filteredFavoriteBaseEndpointsForManagement.length}</span>
                </div>
                <div className="favorites-panel-intro">
                  <p className="muted-small">Los endpoints base se comparten entre todos los métodos REST en el constructor.</p>
                </div>
                {!openFavoriteLists.base && !isFilteringFavorites ? null : filteredFavoriteBaseEndpointsForManagement.length === 0 ? (
                  <p className="muted">No hay endpoints base favoritos que coincidan para este entorno.</p>
                ) : (
                  <div className="history-list">
                    {filteredFavoriteBaseEndpointsForManagement.map((entry) => (
                      <article key={entry.id} className="history-card">
                        <div className="chip-row favorite-summary-badges">
                          <select
                            className={`env-badge env-badge-select env-badge-${entry.environment.toLowerCase()}`}
                            value={entry.environment}
                            onChange={(event) => setFavoriteBaseEndpointEnvironment(entry.id, event.target.value as FavoriteEnvironment)}
                            aria-label={`Entorno del endpoint base favorito ${entry.baseUrl}`}
                            title="Cambiar entorno del endpoint"
                          >
                            <option value="DEV">DEV</option>
                            <option value="PROD">PROD</option>
                            <option value="QA">QA</option>
                          </select>
                        </div>
                        <div className="history-card-title">
                          <input
                            value={entry.name}
                            onChange={(event) => renameFavoriteBaseEndpoint(entry.id, event.target.value)}
                            onBlur={() => commitFavoriteBaseEndpointName(entry.id)}
                            maxLength={40}
                            aria-label={`Nombre del endpoint base favorito ${entry.baseUrl}`}
                          />
                          <input
                            value={entry.baseUrl}
                            onChange={(event) => setFavoriteBaseEndpoints((current) => current.map((candidate) => (candidate.id === entry.id ? { ...candidate, baseUrl: normalizeFavoriteBaseEndpoint(event.target.value) } : candidate)))}
                            aria-label={`Endpoint base favorito ${entry.baseUrl}`}
                          />
                          {editingFavoriteBaseDescriptionId === entry.id ? (
                            <label className="field favorite-inline-description-editor">
                              <span className="visually-hidden">Descripcion del endpoint base favorito</span>
                              <textarea
                                value={favoriteBaseDescriptionDraft}
                                onChange={(event) => updateFavoriteBaseEndpointDescription(entry.id, event.target.value)}
                                onBlur={() => {
                                  if (skipBaseDescriptionBlurRef.current) {
                                    skipBaseDescriptionBlurRef.current = false;
                                    return;
                                  }
                                  clampFavoriteBaseEndpointDescription(entry.id);
                                }}
                                onKeyDown={(event) => {
                                  if (event.key === 'Escape') {
                                    event.preventDefault();
                                    skipBaseDescriptionBlurRef.current = true;
                                    cancelFavoriteBaseEndpointDescriptionEdit(entry.id);
                                    return;
                                  }

                                  if (event.key === 'Enter' && !event.shiftKey) {
                                    event.preventDefault();
                                    clampFavoriteBaseEndpointDescription(entry.id);
                                  }
                                }}
                                rows={2}
                                placeholder="Descripcion para agrupar REST"
                                aria-label={`Descripcion del endpoint base favorito ${entry.baseUrl}`}
                                autoFocus
                              />
                              {renderDescriptionCounter(favoriteBaseDescriptionDraft)}
                            </label>
                          ) : (
                            <button
                              type="button"
                              className="favorite-description-inline-button"
                              onDoubleClick={() => {
                                setEditingFavoriteBaseDescriptionId(entry.id);
                                setFavoriteBaseDescriptionDraft(entry.description);
                              }}
                              title={entry.description || 'Anadir descripcion (doble clic para editar)'}
                            >
                              {entry.description || 'Anadir descripcion (doble clic para editar)'}
                            </button>
                          )}
                        </div>
                        <div className="action-row">
                          <button type="button" className="secondary-button" onClick={() => setBaseEndpoint(entry.baseUrl)}>
                            Usar como base
                          </button>
                          <button type="button" className="ghost-button" onClick={() => setFavoriteBaseEndpoints((current) => current.filter((candidate) => candidate.id !== entry.id))}>
                            Quitar
                          </button>
                        </div>
                      </article>
                    ))}
                  </div>
                )}
              </article>

              <article className="preview-panel">
                <div className="panel-header">
                  {renderFavoriteListTitle('commands', 'Comandos favoritos', openFavoriteLists.commands || isFilteringFavorites, isFilteringFavorites)}
                  <span>{filteredFavoriteCommandsForManagement.length}</span>
                </div>
                <div className="favorites-panel-intro" aria-hidden="true" />
                {!openFavoriteLists.commands && !isFilteringFavorites ? null : filteredFavoriteCommandsForManagement.length === 0 ? (
                  <p className="muted">No hay comandos favoritos que coincidan para este entorno.</p>
                ) : (
                  <div className="history-list">
                    {filteredFavoriteCommandsForManagement.map((entry) => {
                      const latestResult = findLatestGetResultForCommand(entry);

                      return (
                        <article key={entry.id} className="history-card">
                          <div className="chip-row favorite-summary-badges">
                            <button
                              type="button"
                              className="chip chip-button"
                              onClick={() => setMethod(entry.method)}
                              title={`Usar ${entry.method} en el constructor`}
                            >
                              {entry.method}
                            </button>
                          </div>
                          <div className="history-card-title">
                            <input
                              value={entry.name}
                              onChange={(event) => renameFavoriteCommand(entry.id, event.target.value)}
                              onBlur={() => commitFavoriteCommandName(entry.id)}
                              maxLength={40}
                              aria-label={`Nombre del comando favorito ${entry.command}`}
                            />
                            <input
                              value={entry.command}
                              onChange={(event) => setFavoriteCommands((current) => current.map((candidate) => (candidate.id === entry.id ? { ...candidate, command: normalizeFavoriteCommand(event.target.value) } : candidate)))}
                              aria-label={`Comando favorito ${entry.command}`}
                            />
                            {editingFavoriteCommandDescriptionId === entry.id ? (
                              <label className="field favorite-inline-description-editor">
                                <span className="visually-hidden">Descripcion del comando favorito</span>
                                <textarea
                                  value={favoriteCommandDescriptionDraft}
                                  onChange={(event) => updateFavoriteCommandDescription(entry.id, event.target.value)}
                                  onBlur={() => {
                                    if (skipCommandDescriptionBlurRef.current) {
                                      skipCommandDescriptionBlurRef.current = false;
                                      return;
                                    }
                                    clampFavoriteCommandDescription(entry.id);
                                  }}
                                  onKeyDown={(event) => {
                                    if (event.key === 'Escape') {
                                      event.preventDefault();
                                      skipCommandDescriptionBlurRef.current = true;
                                      cancelFavoriteCommandDescriptionEdit(entry.id);
                                      return;
                                    }

                                    if (event.key === 'Enter' && !event.shiftKey) {
                                      event.preventDefault();
                                      clampFavoriteCommandDescription(entry.id);
                                    }
                                  }}
                                  rows={2}
                                  placeholder="Descripcion para agrupar REST"
                                  aria-label={`Descripcion del comando favorito ${entry.command}`}
                                  autoFocus
                                />
                                {renderDescriptionCounter(favoriteCommandDescriptionDraft)}
                              </label>
                            ) : (
                              <button
                                type="button"
                                className="favorite-description-inline-button"
                                onDoubleClick={() => {
                                  setEditingFavoriteCommandDescriptionId(entry.id);
                                  setFavoriteCommandDescriptionDraft(entry.description);
                                }}
                                title={entry.description || 'Anadir descripcion (doble clic para editar)'}
                              >
                                {entry.description || 'Anadir descripcion (doble clic para editar)'}
                              </button>
                            )}
                          </div>

                          {entry.method === 'POST' ? (
                            <label className="field stretch-full">
                              <span>RAW por defecto del comando</span>
                              <textarea
                                value={entry.defaultRawBody ?? ''}
                                onChange={(event) => setFavoriteCommands((current) => current.map((candidate) => (
                                  candidate.id === entry.id ? { ...candidate, defaultRawBody: event.target.value } : candidate
                                )))}
                                rows={4}
                                spellCheck={false}
                                placeholder="Contenido RAW que se aplicara al usar este comando en POST"
                                aria-label={`RAW por defecto para ${entry.command}`}
                              />
                            </label>
                          ) : null}

                          <label className="field stretch-full">
                            <span>Consejo de seguridad al cargar</span>
                            <textarea
                              value={entry.safetyAdvice ?? ''}
                              onChange={(event) => setFavoriteCommands((current) => current.map((candidate) => (
                                candidate.id === entry.id ? { ...candidate, safetyAdvice: event.target.value } : candidate
                              )))}
                              rows={3}
                              placeholder="Dejar vacío para mostrar la confirmación genérica"
                              aria-label={`Consejo de seguridad para ${entry.command}`}
                            />
                          </label>

                          <label className="field stretch-full">
                            <span>Script post-respuesta</span>
                            <textarea
                              value={entry.postResponseScript ?? ''}
                              onChange={(event) => setFavoriteCommands((current) => current.map((candidate) => (candidate.id === entry.id ? { ...candidate, postResponseScript: event.target.value } : candidate)))}
                              rows={8}
                              placeholder="return { id: helpers.get('id') };"
                              aria-label={`Script post-respuesta para ${entry.command}`}
                            />
                          </label>

                          <div className="action-row">
                            <button
                              type="button"
                              className="ghost-button"
                              aria-label={`${isFavoriteSafetyCheckActive(entry) ? 'Desactivar' : 'Activar'} check de seguridad para ${entry.command}`}
                              aria-pressed={isFavoriteSafetyCheckActive(entry)}
                              title={isFavoriteSafetyCheckActive(entry) ? 'Check de seguridad activo' : 'Check de seguridad inactivo'}
                              onClick={() => setFavoriteCommands((current) => current.map((candidate) => (
                                candidate.id === entry.id
                                  ? { ...candidate, safetyCheckActive: !isFavoriteSafetyCheckActive(candidate) }
                                  : candidate
                              )))}
                            >
                              {isFavoriteSafetyCheckActive(entry) ? '🔒' : '🔓'}
                            </button>
                            <button type="button" className="secondary-button" onClick={() => applyFavoriteCommand(entry)}>
                              Usar como comando
                            </button>
                            <button
                              type="button"
                              className="ghost-button"
                              onClick={() => {
                                if (!latestResult) {
                                  setStatusMessage(`No hay respuesta GET reciente asociada a ${entry.command} para generar un sample.`);
                                  return;
                                }

                                generateSampleScriptForCommand(entry, buildPostResponseContext(latestResult));
                              }}
                            >
                              Generar sample script
                            </button>
                            <button
                              type="button"
                              className="ghost-button"
                              onClick={() => {
                                if (!latestResult) {
                                  setStatusMessage(`No hay respuesta GET reciente asociada a ${entry.command} para editar el script.`);
                                  return;
                                }

                                editActiveScriptForCommand(entry, buildPostResponseContext(latestResult));
                              }}
                              disabled={!(entry.postResponseScript?.trim())}
                            >
                              Editar script activo
                            </button>
                            <button type="button" className="ghost-button" onClick={() => setFavoriteCommands((current) => current.filter((candidate) => candidate.id !== entry.id))}>
                              Quitar
                            </button>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                )}
              </article>
            </section>

            <section className={`panel${showFavoriteRequestsSection ? ' split-layout' : ''}`}>
              <article className="preview-panel">
                <div className="panel-header">
                  {renderFavoriteListTitle('endpoints', 'Endpoints favoritos', openFavoriteLists.endpoints || isFilteringFavorites, isFilteringFavorites)}
                  <span>{filteredFavoriteEndpoints.length}</span>
                </div>
                {!openFavoriteLists.endpoints && !isFilteringFavorites ? null : filteredFavoriteEndpoints.length === 0 ? (
                  <p className="muted">No hay endpoints favoritos que coincidan.</p>
                ) : (
                  <div className="history-list">
                    {filteredFavoriteEndpoints.map((entry) => (
                      <article key={entry.id} className="history-card">
                        <div className="favorite-match-card favorite-summary-card">
                          <div className="favorite-match-header">
                            <button
                              type="button"
                              className="favorite-description-button"
                              onClick={() => openFavoriteDescriptionDialog(entry)}
                              title={entry.description || 'Anadir descripcion REST'}
                            >
                              {entry.description || 'Anadir descripcion REST'}
                            </button>
                            <div className="chip-row favorite-summary-badges">
                              <span className="chip">{entry.method}</span>
                              <select
                                className={`env-badge env-badge-select env-badge-${entry.environment.toLowerCase()}`}
                                value={entry.environment}
                                onChange={(event) => setFavoriteEndpointEnvironment(entry.id, event.target.value as FavoriteEnvironment)}
                                aria-label={`Entorno del endpoint favorito ${entry.url}`}
                                title="Cambiar entorno del endpoint"
                              >
                                <option value="DEV">DEV</option>
                                <option value="PROD">PROD</option>
                                <option value="QA">QA</option>
                              </select>
                            </div>
                          </div>
                          <div className="favorite-match-button favorite-summary-surface">
                            <span className="favorite-match-url">{entry.url}</span>
                          </div>
                        </div>

                        <div className="history-card-title">
                          <input
                            value={entry.name}
                            onChange={(event) => renameFavoriteEndpoint(entry.id, event.target.value)}
                            onBlur={() => commitFavoriteEndpointName(entry.id)}
                            maxLength={40}
                            aria-label={`Nombre del endpoint favorito ${entry.url}`}
                          />
                          <input
                            value={entry.description}
                            onChange={(event) => updateFavoriteEndpointDescription(entry.id, event.target.value)}
                            onBlur={() => clampFavoriteEndpointDescription(entry.id)}
                            placeholder="Descripcion para agrupar REST"
                            aria-label={`Descripcion del endpoint favorito ${entry.url}`}
                          />
                          <select value={entry.method} onChange={(event) => setFavoriteEndpoints((current) => current.map((candidate) => (candidate.id === entry.id ? { ...candidate, method: event.target.value as HttpMethod } : candidate)))} aria-label={`Metodo del endpoint favorito ${entry.url}`}>
                            <option value="GET">GET</option>
                            <option value="POST">POST</option>
                          </select>
                        </div>
                        {entry.method === 'POST' ? (
                          <label className="field favorite-endpoint-raw-field">
                            <span>{t('RAW por defecto')}</span>
                            <textarea
                              rows={5}
                              value={entry.defaultRawBody ?? ''}
                              onChange={(event) => setFavoriteEndpoints((current) => current.map((candidate) => (
                                candidate.id === entry.id ? { ...candidate, defaultRawBody: event.target.value } : candidate
                              )))}
                              placeholder="Body RAW que se cargara al elegir este endpoint"
                            />
                            <small className="muted-small">{t('Se aplicará al cargar este endpoint POST en Inicio.')}</small>
                          </label>
                        ) : null}
                        <label className="field stretch-full">
                          <span>Consejo de seguridad al cargar</span>
                          <textarea
                            rows={3}
                            value={entry.safetyAdvice ?? ''}
                            onChange={(event) => setFavoriteEndpoints((current) => current.map((candidate) => (
                              candidate.id === entry.id ? { ...candidate, safetyAdvice: event.target.value } : candidate
                            )))}
                            placeholder="Dejar vacío para mostrar la confirmación genérica"
                          />
                        </label>
                        <div className="action-row">
                          <button
                            type="button"
                            className="ghost-button"
                            aria-label={`${isFavoriteSafetyCheckActive(entry) ? 'Desactivar' : 'Activar'} check de seguridad para ${entry.url}`}
                            aria-pressed={isFavoriteSafetyCheckActive(entry)}
                            title={isFavoriteSafetyCheckActive(entry) ? 'Check de seguridad activo' : 'Check de seguridad inactivo'}
                            onClick={() => setFavoriteEndpoints((current) => current.map((candidate) => (
                              candidate.id === entry.id
                                ? { ...candidate, safetyCheckActive: !isFavoriteSafetyCheckActive(candidate) }
                                : candidate
                            )))}
                          >
                            {isFavoriteSafetyCheckActive(entry) ? '🔒' : '🔓'}
                          </button>
                          <button type="button" className="secondary-button" onClick={() => applyFavoriteEndpoint(entry.url, entry.method, undefined, entry.defaultRawBody, entry.safetyAdvice, isFavoriteSafetyCheckActive(entry))}>
                            Cargar en endpoint {entry.method}
                          </button>
                          <button type="button" className="ghost-button" onClick={() => setFavoriteEndpoints((current) => current.filter((candidate) => candidate.id !== entry.id))}>
                            Quitar
                          </button>
                        </div>
                      </article>
                    ))}
                  </div>
                )}
              </article>

              {showFavoriteRequestsSection ? (
                <article className="preview-panel">
                  <div className="panel-header">
                    <h2>Peticiones favoritas completas</h2>
                    <span>{filteredFavoriteRequests.length}</span>
                  </div>
                  {filteredFavoriteRequests.length === 0 ? (
                    <p className="muted">No hay peticiones favoritas que coincidan.</p>
                  ) : (
                    <div className="history-list">
                      {filteredFavoriteRequests.map((entry) => (
                        <article key={entry.id} className="history-card">
                          <div className="favorite-match-card favorite-summary-card">
                            <div className="favorite-match-header">
                              <span
                                className="favorite-description-label"
                                title={entry.description || 'Descripcion para agrupar REST'}
                              >
                                {entry.description || 'Descripcion para agrupar REST'}
                              </span>
                              <div className="chip-row favorite-summary-badges">
                                <span className="chip">{entry.method}</span>
                                <span className={`env-badge env-badge-${entry.environment.toLowerCase()}`}>{entry.environment}</span>
                                <span className="chip">{entry.source === 'history' ? 'Desde historial' : 'Desde inicio'}</span>
                              </div>
                            </div>
                            <div className="favorite-match-button favorite-summary-surface">
                              <span className="favorite-match-url">{entry.url}</span>
                            </div>
                          </div>

                          <div className="history-card-title">
                            <input
                              value={entry.name}
                              onChange={(event) => renameFavoriteRequest(entry.id, event.target.value)}
                              onBlur={() => commitFavoriteRequestName(entry.id)}
                              maxLength={40}
                              aria-label={`Nombre de la peticion favorita ${entry.url}`}
                            />
                            <input
                              value={entry.description}
                              onChange={(event) => updateFavoriteRequestDescription(entry.id, event.target.value)}
                              onBlur={() => clampFavoriteRequestDescription(entry.id)}
                              placeholder="Descripcion para agrupar REST"
                              aria-label={`Descripcion de la peticion favorita ${entry.url}`}
                            />
                            {renderDescriptionCounter(entry.description)}
                            <select value={entry.environment} onChange={(event) => setFavoriteRequestEnvironment(entry.id, event.target.value as FavoriteEnvironment)} aria-label={`Entorno de la peticion favorita ${entry.name}`}>
                              <option value="DEV">DEV</option>
                              <option value="PROD">PROD</option>
                              <option value="QA">QA</option>
                            </select>
                            <p className="muted-small">{entry.url}</p>
                          </div>
                          <div className="action-row">
                            <button type="button" className="secondary-button" disabled={isSending} onClick={() => requestExecuteFavorite(entry)}>
                              Repetir con confirmacion
                            </button>
                            <button type="button" className="ghost-button" onClick={() => applyFavoriteRequest(entry)}>
                              Cargar en inicio
                            </button>
                            <button type="button" className="ghost-button" onClick={() => removeFavoriteRequest(entry.id)}>
                              Eliminar
                            </button>
                          </div>
                        </article>
                      ))}
                    </div>
                  )}
                </article>
              ) : null}
            </section>
          </>
        ) : null}

        {confirmDialog ? (
          <div className="modal-backdrop" role="presentation" onClick={closeConfirmDialog}>
            <section
              className="confirm-dialog"
              role="dialog"
              aria-modal="true"
              aria-labelledby="confirm-dialog-title"
              onClick={(event) => event.stopPropagation()}
            >
              <div className="panel-header">
                <h2 id="confirm-dialog-title">{confirmDialog.title}</h2>
              </div>
              <p>{confirmDialog.description}</p>
              <ul className="flat-list confirm-detail-list">
                {confirmDialog.detailLines.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
              {confirmDialog.requiredConfirmation ? (
                <label className="field confirm-word-field">
                  <span>{`Escribe ${confirmDialog.requiredConfirmation} para continuar`}</span>
                  <input
                    type="text"
                    value={confirmationInput}
                    onChange={(event) => setConfirmationInput(event.target.value)}
                    autoComplete="off"
                    autoCapitalize="characters"
                    spellCheck={false}
                  />
                </label>
              ) : null}
              {confirmDialog.sessionKey ? (
                <label className="checkbox-field confirm-session-checkbox">
                  <input
                    type="checkbox"
                    checked={skipCurrentDialogForSession}
                    onChange={(event) => setSkipCurrentDialogForSession(event.target.checked)}
                  />
                  <span>No volver a preguntar durante esta sesion</span>
                </label>
              ) : null}
              <div className="action-row confirm-actions">
                <button type="button" className="ghost-button" onClick={closeConfirmDialog}>
                  Cancelar
                </button>
                <button
                  type="button"
                  className="primary-button"
                  onClick={confirmDialogAction}
                  disabled={Boolean(confirmDialog.requiredConfirmation && confirmationInput.trim().toUpperCase() !== confirmDialog.requiredConfirmation)}
                >
                  {confirmDialog.confirmLabel}
                </button>
              </div>
            </section>
          </div>
        ) : null}

        {endpointParamGroupDialog ? (
          <div className="modal-backdrop" role="presentation">
            <section
              className="confirm-dialog"
              role="dialog"
              aria-modal="true"
              aria-labelledby="endpoint-param-group-dialog-title"
              onClick={(event) => event.stopPropagation()}
            >
              <div className="panel-header">
                <h2 id="endpoint-param-group-dialog-title">Anadir grupo de parametros</h2>
              </div>
              <p>
                Pega una lista (una linea por valor). Se creara una nueva tupla por cada valor para el mismo endpoint/comando.
              </p>
              {endpointParamGroupDialog.tokens.length >= 2 ? (
                <label className="field">
                  <span>Modo de generacion</span>
                  <select
                    value={endpointParamGroupDialog.mode}
                    onChange={(event) => {
                      const mode = event.target.value as 'single' | 'relations';
                      setEndpointParamGroupDialog((current) => {
                        if (!current) {
                          return current;
                        }

                        return {
                          ...current,
                          mode,
                        };
                      });
                    }}
                  >
                    <option value="single">Bloque simple (1 parametro)</option>
                    <option value="relations">Relacion parametros (producto cartesiano)</option>
                  </select>
                </label>
              ) : null}

              {endpointParamGroupDialog.mode === 'relations' && endpointParamGroupDialog.tokens.length >= 2 ? (
                <>
                  <p className="muted-small">
                    {`Define valores por parametro y crea una o varias relaciones. Ejemplo: por cada {{${endpointParamGroupDialog.tokens[0] ?? 'param1'}}} combinar con todos los valores de {{${endpointParamGroupDialog.tokens[1] ?? 'param2'}}}.`}
                  </p>

                  <div className="endpoint-param-relations-list">
                    {endpointParamGroupDialog.relations.map((relation, relationIndex) => (
                      <div key={relation.id} className="endpoint-param-relation-row">
                        <label className="field endpoint-param-relation-field">
                          <span>Por cada</span>
                          <select
                            value={relation.sourceToken}
                            onChange={(event) => {
                              const nextSource = event.target.value;
                              setEndpointParamGroupDialog((current) => {
                                if (!current) {
                                  return current;
                                }

                                return {
                                  ...current,
                                  relations: current.relations.map((item) => (
                                    item.id === relation.id ? { ...item, sourceToken: nextSource } : item
                                  )),
                                };
                              });
                            }}
                          >
                            {endpointParamGroupDialog.tokens.map((token) => (
                              <option key={`relation-source-${relation.id}-${token}`} value={token}>{`{{${token}}}`}</option>
                            ))}
                          </select>
                        </label>

                        <label className="field endpoint-param-relation-field">
                          <span>Combinar con</span>
                          <select
                            value={relation.targetToken}
                            onChange={(event) => {
                              const nextTarget = event.target.value;
                              setEndpointParamGroupDialog((current) => {
                                if (!current) {
                                  return current;
                                }

                                return {
                                  ...current,
                                  relations: current.relations.map((item) => (
                                    item.id === relation.id ? { ...item, targetToken: nextTarget } : item
                                  )),
                                };
                              });
                            }}
                          >
                            {endpointParamGroupDialog.tokens.map((token) => (
                              <option key={`relation-target-${relation.id}-${token}`} value={token}>{`{{${token}}}`}</option>
                            ))}
                          </select>
                        </label>

                        <button
                          type="button"
                          className="ghost-button endpoint-param-relation-delete"
                          onClick={() => {
                            setEndpointParamGroupDialog((current) => {
                              if (!current) {
                                return current;
                              }

                              if (current.relations.length <= 1) {
                                return current;
                              }

                              return {
                                ...current,
                                relations: current.relations.filter((item) => item.id !== relation.id),
                              };
                            });
                          }}
                          disabled={endpointParamGroupDialog.relations.length <= 1}
                          title="Eliminar relacion"
                          aria-label="Eliminar relacion"
                        >
                          Eliminar
                        </button>

                        {relationIndex === endpointParamGroupDialog.relations.length - 1 ? (
                          <button
                            type="button"
                            className="secondary-button endpoint-param-relation-add"
                            onClick={() => {
                              setEndpointParamGroupDialog((current) => {
                                if (!current) {
                                  return current;
                                }

                                const sourceToken = current.tokens[0] ?? '';
                                const targetToken = current.tokens[1] ?? current.tokens[0] ?? '';
                                if (!sourceToken || !targetToken) {
                                  return current;
                                }

                                return {
                                  ...current,
                                  relations: [...current.relations, {
                                    id: createHistoryId(),
                                    sourceToken,
                                    targetToken,
                                  }],
                                };
                              });
                            }}
                            title="Anadir relacion"
                            aria-label="Anadir relacion"
                          >
                            +
                          </button>
                        ) : null}
                      </div>
                    ))}
                  </div>

                  <div className="endpoint-param-token-blocks-grid">
                    {endpointParamGroupDialog.tokens.map((token) => (
                      <label key={`endpoint-token-block-${token}`} className="field">
                        <span>{`Valores para {{${token}}}`}</span>
                        <textarea
                          rows={6}
                          value={endpointParamGroupDialog.tokenBlocks[token] ?? ''}
                          onChange={(event) => {
                            const nextText = event.target.value;
                            setEndpointParamGroupDialog((current) => {
                              if (!current) {
                                return current;
                              }

                              return {
                                ...current,
                                tokenBlocks: {
                                  ...current.tokenBlocks,
                                  [token]: nextText,
                                },
                              };
                            });
                          }}
                          placeholder={'valor-1\nvalor-2\nvalor-3'}
                        />
                      </label>
                    ))}
                  </div>
                </>
              ) : (
                <>
                  <label className="field">
                    <span>Parametro objetivo</span>
                    <select
                      value={endpointParamGroupDialog.selectedToken}
                      onChange={(event) => {
                        const token = event.target.value;
                        setEndpointParamGroupDialog((current) => {
                          if (!current) {
                            return current;
                          }

                          return {
                            ...current,
                            selectedToken: token,
                          };
                        });
                      }}
                    >
                      {endpointParamGroupDialog.tokens.map((token) => (
                        <option key={`endpoint-param-group-token-${token}`} value={token}>{`{{${token}}}`}</option>
                      ))}
                    </select>
                  </label>
                  <label className="field">
                    <span>Bloque de valores</span>
                    <textarea
                      rows={8}
                      value={endpointParamGroupDialog.blockText}
                      onChange={(event) => {
                        const nextText = event.target.value;
                        setEndpointParamGroupDialog((current) => {
                          if (!current) {
                            return current;
                          }

                          return {
                            ...current,
                            blockText: nextText,
                          };
                        });
                      }}
                      placeholder={'201619339415213110226020\n200218039422587040226021\n...'}
                      autoFocus
                    />
                  </label>
                </>
              )}
              <div className="action-row confirm-actions">
                <button type="button" className="ghost-button" onClick={closeEndpointParamGroupDialog}>
                  Cancelar
                </button>
                <button type="button" className="primary-button" onClick={applyEndpointParamGroupDialog}>
                  Generar tuplas
                </button>
              </div>
            </section>
          </div>
        ) : null}

        {sampleScriptDialog ? (
          <div className="modal-backdrop" role="presentation" onClick={closeSampleScriptDialog}>
            <section
              className="confirm-dialog sample-script-dialog"
              role="dialog"
              aria-modal="true"
              aria-labelledby="sample-script-dialog-title"
              onClick={(event) => event.stopPropagation()}
            >
              <header className="panel-header">
                <h2 id="sample-script-dialog-title">{sampleScriptDialog.mode === 'edit' ? 'Editar script activo' : 'Generar sample script'}</h2>
                <span>{sampleScriptDialog.commandLabel}</span>
              </header>

              <p className="muted-small">
                Haz clic en los campos para expandir/contraer. Selecciona los que deseas mostrar en la tabla.
              </p>

              <div className="sample-script-search-row">
                <input
                  type="text"
                  placeholder="Buscar campos (ej: destination, string, value)..."
                  value={sampleScriptDialog.searchFilter || ''}
                  onChange={(event) => setSampleScriptDialog((current) => current ? { ...current, searchFilter: event.target.value } : null)}
                  className="sample-script-search-input"
                  autoFocus
                />
              </div>

              <div className="sample-script-quick-actions">
                <button type="button" className="ghost-button" onClick={() => selectSampleScriptPathsByPrefix('meta.')}>Solo meta</button>
                <button type="button" className="ghost-button" onClick={() => selectSampleScriptPathsByPrefix('headers.')}>Solo headers</button>
                <button type="button" className="ghost-button" onClick={() => selectSampleScriptPathsByPrefix('body.')}>Solo body</button>
              </div>

              <label className="sample-script-select-all">
                <input
                  type="checkbox"
                  checked={sampleScriptDialog.selectedPaths.length === sampleScriptDialog.suggestedPaths.length && sampleScriptDialog.suggestedPaths.length > 0}
                  onChange={toggleAllSampleScriptPaths}
                />
                <span>{sampleScriptDialog.selectedPaths.length === sampleScriptDialog.suggestedPaths.length && sampleScriptDialog.suggestedPaths.length > 0 ? 'Deseleccionar todos' : 'Seleccionar todos'}</span>
              </label>

              <div className="sample-script-path-list">
                {renderPathTreeNodes(
                  sampleScriptDialog.pathTreeNodes
                    ? filterPathTree(sampleScriptDialog.pathTreeNodes, sampleScriptDialog.searchFilter || '')
                    : [],
                  sampleScriptDialog.selectedPaths,
                  sampleScriptDialog.expandedNodes || new Set(),
                  toggleSampleScriptPath,
                  togglePathTreeNodeExpansion
                )}
              </div>

              <div className="action-row confirm-actions">
                <button type="button" className="ghost-button" onClick={closeSampleScriptDialog}>
                  Cancelar
                </button>
                <button type="button" className="primary-button" onClick={saveSampleScriptDialog}>
                  {sampleScriptDialog.mode === 'edit' ? 'Guardar cambios del script' : 'Generar script'}
                </button>
              </div>
            </section>
          </div>
        ) : null}

        {descriptionDialog ? (
          <div className="modal-backdrop" role="presentation" onClick={closeFavoriteDescriptionDialog}>
            <section
              className="confirm-dialog"
              role="dialog"
              aria-modal="true"
              aria-labelledby="description-dialog-title"
              onClick={(event) => event.stopPropagation()}
            >
              <div className="panel-header">
                <h2 id="description-dialog-title">{descriptionDialog.title}</h2>
              </div>
              <p>Define una descripcion corta para agrupar este REST desde la pantalla de inicio.</p>
              <label className="field">
                <span>Descripcion REST</span>
                <input
                  value={descriptionDraft}
                  onChange={(event) => setDescriptionDraft(event.target.value)}
                  placeholder="Ej.: Aisles, Devices, Orders..."
                  autoFocus
                />
                {renderDescriptionCounter(descriptionDraft)}
              </label>
              <div className="action-row confirm-actions">
                <button type="button" className="ghost-button" onClick={closeFavoriteDescriptionDialog}>
                  Cancelar
                </button>
                <button type="button" className="primary-button" onClick={saveFavoriteDescriptionDialog}>
                  Guardar descripcion
                </button>
              </div>
            </section>
          </div>
        ) : null}

        {showSettingsDialog ? (
          <div className="modal-backdrop" role="presentation" onClick={() => setShowSettingsDialog(false)}>
            <section
              className="confirm-dialog settings-dialog"
              role="dialog"
              aria-modal="true"
              aria-labelledby="settings-dialog-title"
              onClick={(event) => event.stopPropagation()}
            >
              <div className="panel-header">
                <h2 id="settings-dialog-title">Configuracion</h2>
              </div>
              <p>Ajusta las preferencias globales de la aplicación.</p>

              <label className="field">
                <span>Tema de colores</span>
                <select
                  value={selectedThemePalette}
                  onChange={(event) => setSelectedThemePalette(event.target.value as ThemePaletteId)}
                >
                  {THEME_PALETTE_OPTIONS.map((palette) => (
                    <option key={`theme-palette-${palette.id}`} value={palette.id}>
                      {getTranslatedThemePaletteLabel(appLanguage, palette.id, palette.label)}
                    </option>
                  ))}
                </select>
                <small className="muted-small">{t(selectedThemePaletteOption.description)}</small>
              </label>

              <label className="field">
                <span>Idioma de la aplicacion</span>
                <select
                  value={appLanguage}
                  onChange={(event) => setAppLanguage(event.target.value as AppLanguage)}
                >
                  {appLanguageOptions.map((languageOption) => (
                    <option key={`language-${languageOption.id}`} value={languageOption.id}>
                      {getLanguageOptionLabel(appLanguage, languageOption.id)}
                    </option>
                  ))}
                </select>
              </label>

              <div className="field settings-theme-mode-field">
                <span>Modo del tema</span>
                <button
                  type="button"
                  className="ghost-button settings-theme-toggle-button"
                  onClick={() => setIsNightMode((current) => !current)}
                  aria-label={isNightMode ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro'}
                  title={isNightMode ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro'}
                >
                  <span className="theme-toggle-icon" aria-hidden="true">{isNightMode ? '☀️' : '🌙'}</span>
                  {isNightMode ? 'Modo claro' : 'Modo oscuro'}
                </button>
              </div>

              <label className="field">
                <span>Modo de interfaz</span>
                <select value={interfaceMode} onChange={(event) => setInterfaceMode(event.target.value as InterfaceMode)}>
                  <option value="basic">{appLanguage === 'en' ? 'Basic' : 'Basico'}</option>
                  <option value="advanced">{appLanguage === 'en' ? 'Advanced' : 'Avanzado'}</option>
                </select>
              </label>

              <label className="field">
                <span>{t('Timeout por defecto (ms)')}</span>
                <input
                  type="number"
                  min={1000}
                  max={120000}
                  step={500}
                  value={timeoutMs}
                  onChange={(event) => {
                    const parsed = Number(event.target.value);
                    if (Number.isInteger(parsed) && parsed >= 1000 && parsed <= 120000) {
                      setTimeoutMs(parsed);
                    }
                  }}
                />
              </label>

              <div className="field settings-method-filter-field">
                <label className="checkbox-field compact-checkbox-field">
                  <input
                    type="checkbox"
                    checked={basicMethodFilterEnabled}
                    onChange={(event) => setBasicMethodFilterEnabled(event.target.checked)}
                  />
                  <span>{t('Deshabilitar métodos en vista básica')}</span>
                </label>
                {basicMethodFilterEnabled ? (
                  <div className="settings-method-filter-list">
                    <small className="muted-small">{t('Marca los métodos que no quieres mostrar en la vista básica.')}</small>
                    {HTTP_METHOD_ORDER.map((candidateMethod) => (
                      <label key={`basic-method-disabled-${candidateMethod}`} className="checkbox-field compact-checkbox-field">
                        <input
                          type="checkbox"
                          checked={disabledBasicMethods[candidateMethod]}
                          onChange={(event) => {
                            const nextValue = event.target.checked;
                            setDisabledBasicMethods((current) => {
                              const next = { ...current, [candidateMethod]: nextValue };
                              if (HTTP_METHOD_ORDER.every((item) => next[item])) {
                                return { ...next, [candidateMethod]: false };
                              }
                              return next;
                            });
                          }}
                        />
                        <span>{candidateMethod}</span>
                      </label>
                    ))}
                  </div>
                ) : null}
              </div>

              <div className="field settings-method-filter-field">
                <label className="checkbox-field compact-checkbox-field">
                  <input
                    type="checkbox"
                    checked={defaultSafetyChecksEnabled}
                    onChange={(event) => setDefaultSafetyChecksEnabled(event.target.checked)}
                  />
                  <span>Habilitar por defecto check de seguridad para métodos</span>
                </label>
                {defaultSafetyChecksEnabled ? (
                  <div className="settings-method-filter-list">
                    <small className="muted-small">Elige los métodos que pedirán confirmación por defecto.</small>
                    {HTTP_METHOD_ORDER.map((candidateMethod) => (
                      <label key={`default-safety-check-${candidateMethod}`} className="checkbox-field compact-checkbox-field">
                        <input
                          type="checkbox"
                          checked={defaultSafetyCheckMethods[candidateMethod]}
                          onChange={(event) => setDefaultSafetyCheckMethods((current) => ({
                            ...current,
                            [candidateMethod]: event.target.checked,
                          }))}
                        />
                        <span>{candidateMethod}</span>
                      </label>
                    ))}
                  </div>
                ) : null}
              </div>

              <label className="field checkbox-field compact-checkbox-field settings-dialog-checkbox">
                <input type="checkbox" checked={allowInsecureTls} onChange={(event) => setAllowInsecureTls(event.target.checked)} />
                <span>{appLanguage === 'en' ? 'Allow self-signed TLS (testing only)' : 'Permitir TLS autofirmado (solo pruebas)'}</span>
              </label>

              <label className="field checkbox-field compact-checkbox-field settings-dialog-checkbox">
                <input type="checkbox" checked={stopOnError} onChange={(event) => setStopOnError(event.target.checked)} />
                <span>{appLanguage === 'en' ? 'Stop batch on first error' : 'Detener el lote al primer error'}</span>
              </label>

              <label className="field checkbox-field compact-checkbox-field settings-dialog-checkbox">
                <input type="checkbox" checked={autoExpandResults} onChange={(event) => setAutoExpandResults(event.target.checked)} />
                <span>{t('Expandir automáticamente los resultados detallados')}</span>
              </label>

              {autoExpandResults ? (
                <label className="field settings-dialog-number-field">
                  <span>{t('Máximo de resultados detallados a abrir automáticamente')}</span>
                  <input
                    type="number"
                    min={1}
                    max={100}
                    step={1}
                    value={autoExpandResultsLimit}
                    onChange={(event) => {
                      const parsed = Number(event.target.value);
                      if (Number.isInteger(parsed) && parsed >= 1) {
                        setAutoExpandResultsLimit(Math.min(parsed, 100));
                      }
                    }}
                  />
                  <small className="muted-small">{t('Si el número de resultados supera este límite, no se abrirá ninguno automáticamente.')}</small>
                </label>
              ) : null}

              <label className="field">
                <span>{t('Horas de caché de resultados en el historial')}</span>
                <input
                  type="number"
                  min={1}
                  max={8760}
                  step={1}
                  value={historyScriptCacheHours}
                  onChange={(event) => {
                    const parsed = Number(event.target.value);
                    if (Number.isInteger(parsed) && parsed >= 1) {
                      setHistoryScriptCacheHours(Math.min(parsed, 8760));
                    }
                  }}
                />
                <small className="muted-small">{t('Las visualizaciones guardadas en el historial se eliminan al superar este tiempo desde el lanzamiento.')}</small>
              </label>

              <label className="field">
                <span>Mostrar listado de comandos favoritos en constructor</span>
                <select
                  value={showFavoriteCommandsListInComposer ? 'true' : 'false'}
                  onChange={(event) => setShowFavoriteCommandsListInComposer(event.target.value === 'true')}
                >
                  <option value="false">{appLanguage === 'en' ? 'No' : 'No'}</option>
                  <option value="true">{appLanguage === 'en' ? 'Yes' : 'Si'}</option>
                </select>
              </label>

              <label className="field checkbox-field compact-checkbox-field settings-dialog-checkbox">
                <input
                  type="checkbox"
                  checked={autoCollapseEndpoints}
                  onChange={(event) => {
                    setAutoCollapseEndpoints(event.target.checked);
                    setEndpointListCollapsedByUser({ GET: null, POST: null });
                  }}
                />
                <span>{t('Plegar automáticamente los endpoints salvo el último')}</span>
              </label>

              {autoCollapseEndpoints ? (
                <label className="field settings-dialog-number-field">
                  <span>{t('Plegar al superar este número de endpoints')}</span>
                  <input
                    type="number"
                    min={1}
                    max={100}
                    step={1}
                    value={autoCollapseEndpointsLimit}
                    onChange={(event) => {
                      const parsed = Number(event.target.value);
                      if (Number.isInteger(parsed) && parsed >= 1) {
                        setAutoCollapseEndpointsLimit(Math.min(parsed, 100));
                        setEndpointListCollapsedByUser({ GET: null, POST: null });
                      }
                    }}
                  />
                </label>
              ) : null}

              <div className="action-row confirm-actions">
                <button type="button" className="primary-button" onClick={() => setShowSettingsDialog(false)}>
                  Cerrar
                </button>
              </div>
            </section>
          </div>
        ) : null}

        {resultDetailsContextMenu ? (
          <div className="result-context-menu-backdrop" role="presentation" onClick={closeResultDetailsContextMenu}>
            <div
              className="result-context-menu"
              role="menu"
              style={{ left: `${resultDetailsContextMenu.x}px`, top: `${resultDetailsContextMenu.y}px` }}
              onClick={(event) => event.stopPropagation()}
              onContextMenu={(event) => event.preventDefault()}
            >
              {resultDetailsContextMenu.isExpanded ? (
                <button type="button" className="result-context-menu-item" onClick={collapseResultDetailsFromContextMenu}>
                  Recoger desplegable
                </button>
              ) : (
                <button type="button" className="result-context-menu-item" onClick={toggleResultDetailsFromContextMenu}>
                  Expandir desplegable
                </button>
              )}
            </div>
          </div>
        ) : null}
      </main>
    </div>
  );
}

export default App;




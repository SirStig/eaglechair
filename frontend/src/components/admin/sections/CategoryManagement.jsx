import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  DndContext,
  closestCenter,
  PointerSensor,
  KeyboardSensor,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import {
  arrayMove,
  SortableContext,
  useSortable,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import Card from '../../ui/Card';
import Button from '../../ui/Button';
import apiClient from '../../../config/apiClient';
import { resolveImageUrl } from '../../../utils/apiHelpers';
import ResponsiveImage from '../../ui/ResponsiveImage';
import { Edit2, Trash2, FolderTree, GripVertical, ChevronUp, ChevronDown, RotateCcw } from 'lucide-react';
import CategoryEditor from './CategoryEditor';
import { useUrlState, useSetUrlParams } from '../../../hooks/useUrlState';
import StatusTabs from '../StatusTabs';
import PermanentDeleteModal from '../PermanentDeleteModal';
import { AdminPage, AdminPageHeader } from '../ui/AdminPage';
import useBulkSelection, { useExclusiveSelections } from '../../../hooks/useBulkSelection';
import BulkActionBar from '../bulk/BulkActionBar';
import { idAction, retiredBy } from '../bulk/bulkActions';
import { SelectAllCheckbox, RowCheckbox, SelectCell } from '../bulk/SelectCheckbox';
import { openOnRowClick } from '../bulk/rowClick';

const BaseCustomizerBadge = ({ value }) => {
  if (value == null) return null;
  return (
    <span
      className={`mt-1 block w-fit rounded px-2 py-0.5 text-xs font-medium ${
        value ? 'border border-primary-800 bg-primary-900/30 text-primary-300' : 'border border-dark-600 text-dark-400'
      }`}
      title="Barstool base customizer"
    >
      {value ? 'Change the base' : 'No base change'}
    </span>
  );
};

function compareValues(a, b, dir) {
  const va = a == null ? '' : a;
  const vb = b == null ? '' : b;
  const mult = dir === 'asc' ? 1 : -1;
  if (typeof va === 'number' && typeof vb === 'number') return mult * (va - vb);
  return mult * (String(va).localeCompare(String(vb), undefined, { numeric: true }) || 0);
}

function childDragId(parentId, subcat) {
  return `child-${parentId}-${subcat.type || 'subcategory'}-${subcat.id}`;
}

function dragGroup(id) {
  const text = String(id);
  if (!text.startsWith('child-')) return 'category';
  const parentId = text.split('-')[1];
  return `child-${parentId}`;
}

function SortableTh({ label, sortKey, activeSortBy, sortDir, onSort, className = '' }) {
  if (sortKey == null) return <th className={className}>{label}</th>;
  const isActive = activeSortBy === sortKey;
  return (
    <th className={className}>
      <button
        type="button"
        onClick={() => onSort(sortKey)}
        className="inline-flex items-center gap-1 text-left font-semibold text-dark-200 hover:text-dark-100 transition-colors"
      >
        {label}
        {isActive ? (sortDir === 'asc' ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />) : <ChevronUp className="w-4 h-4 opacity-40" />}
      </button>
    </th>
  );
}
import { useToast } from '../../../contexts/ToastContext';
import { useAdminRefresh } from '../../../contexts/AdminRefreshContext';
import DeleteGate from '../DeleteGate';
import { apiErrorText } from '../formFeedback';

function SortableSubcategoryRow({ subcat, parentId, index, dragDisabled, catSel, subSel, onEdit, onDelete }) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: childDragId(parentId, subcat), disabled: dragDisabled });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
  };
  const selection = subcat.type === 'category' ? catSel : subSel;

  return (
    <tr
      ref={setNodeRef}
      style={style}
      className={`cursor-pointer bg-dark-750/50 hover:bg-dark-700 transition-colors ${isDragging ? 'opacity-50 bg-dark-700 z-10' : ''} ${selection.isSelected(subcat.id) ? 'bg-primary-900/15' : ''}`}
      onClick={openOnRowClick(() => onEdit(subcat))}
    >
      {/* Nested categories live in the categories table, subcategories in their own */}
      <SelectCell
        selection={selection}
        id={subcat.id}
        label={`Select ${subcat.name}`}
        className="px-2 sm:px-3 py-3"
      />
      <td className="px-2 sm:px-3 py-3 align-top">
        <div className="flex items-center gap-1 pl-4">
          <span className="text-dark-500 font-mono text-xs tabular-nums w-6">{index}</span>
          {!dragDisabled && (
            <button
              type="button"
              className="p-1 rounded cursor-grab active:cursor-grabbing touch-none text-dark-400 hover:text-dark-200 hover:bg-dark-700"
              {...attributes}
              {...listeners}
              aria-label={`Drag to reorder ${subcat.name}`}
            >
              <GripVertical className="w-4 h-4" />
            </button>
          )}
        </div>
      </td>
      <td className="px-6 py-3">
        <div className="flex items-center gap-2 pl-8">
          {subcat.icon_url ? (
            <ResponsiveImage
              sizes="32px"
              fullResolution={false}
              src={resolveImageUrl(subcat.icon_url)}
              alt={subcat.name}
              className="w-8 h-8 object-contain rounded-lg border border-dark-600"
            />
          ) : (
            <div className="w-8 h-8 bg-dark-600 rounded-lg border border-dark-500 flex items-center justify-center">
              <FolderTree className="w-4 h-4 text-dark-500" />
            </div>
          )}
        </div>
      </td>
      <td className="px-6 py-3">
        <div className="flex items-center gap-2">
          <span className="text-dark-400 text-xs">└</span>
          <div>
            <div className="text-sm font-medium text-dark-200">{subcat.name}</div>
            <div className="text-xs text-dark-500 mt-0.5">
              {subcat.type === 'category' ? 'Nested category' : 'Subcategory'} · Order: {subcat.display_order}
            </div>
          </div>
        </div>
      </td>
      <td className="px-6 py-3">
        <code className="text-xs text-dark-400 bg-dark-700 px-2 py-1 rounded">/{subcat.slug}</code>
      </td>
      <td className="px-6 py-3">
        <div className="text-xs text-dark-400 line-clamp-1 max-w-md">
          {subcat.description || <span className="text-dark-500 italic">No description</span>}
        </div>
      </td>
      <td className="px-6 py-3">
        <span className="text-dark-600 text-xs">—</span>
      </td>
      <td className="px-6 py-3">
        <span className={`inline-flex items-center px-2 py-0.5 rounded text-xs font-medium ${
          subcat.is_active
            ? 'bg-green-900/30 border border-green-800 text-green-400'
            : 'bg-red-900/30 border border-red-800 text-red-400'
        }`}>
          {subcat.is_active ? 'Active' : 'Inactive'}
        </span>
        <BaseCustomizerBadge value={subcat.base_customizer} />
      </td>
      <td className="px-6 py-3">
        <div className="flex items-center justify-end gap-2">
          <button
            onClick={() => onEdit(subcat)}
            className="p-1.5 text-primary-400 hover:bg-primary-900/20 rounded-lg transition-colors"
            title="Edit subcategory"
          >
            <Edit2 className="w-3.5 h-3.5" />
          </button>
          <DeleteGate>
          <button
            onClick={() => onDelete(subcat)}
            className="p-1.5 text-red-400 hover:bg-red-900/20 rounded-lg transition-colors"
            title="Delete subcategory"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
          </DeleteGate>
        </div>
      </td>
    </tr>
  );
}

function SortableCategoryRow({ category, index, isExpanded, hasSubcategories, onToggle, getSubcategoryCount, getCategoryName, handleEdit, handleDelete, handleCreateSubcategory, handleEditSubcategory, handleDeleteSubcategory, expandedCategories, dragDisabled, catSel, subSel }) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: String(category.id), disabled: dragDisabled });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
  };

  return (
    <React.Fragment>
      <tr
        ref={setNodeRef}
        style={style}
        className={`cursor-pointer hover:bg-dark-750 transition-colors ${isDragging ? 'opacity-50 bg-dark-700 z-10' : ''} ${catSel.isSelected(category.id) ? 'bg-primary-900/15' : ''}`}
        onClick={openOnRowClick(() => handleEdit(category))}
      >
        <SelectCell selection={catSel} id={category.id} label={`Select ${category.name}`} className="px-2 sm:px-3 py-3 align-top" />
        <td className="px-2 sm:px-3 py-3 align-top">
          <div className="flex items-center gap-1">
            <span className="text-dark-400 font-mono text-xs sm:text-sm tabular-nums w-6">{index}</span>
            {!dragDisabled && (
              <button
                type="button"
                className="p-1 rounded cursor-grab active:cursor-grabbing touch-none text-dark-400 hover:text-dark-200 hover:bg-dark-700"
                {...attributes}
                {...listeners}
                aria-label="Drag to reorder"
              >
                <GripVertical className="w-4 h-4" />
              </button>
            )}
          </div>
        </td>
        <td className="px-3 sm:px-6 py-3 sm:py-4">
          <div className="flex items-center gap-2">
            {hasSubcategories && (
              <button
                onClick={() => onToggle(category.id)}
                className="p-1 hover:bg-dark-700 rounded transition-colors"
                title={isExpanded ? 'Collapse' : 'Expand'}
              >
                <svg 
                  className={`w-4 h-4 text-dark-400 transition-transform ${isExpanded ? 'rotate-90' : ''}`}
                  fill="none" 
                  stroke="currentColor" 
                  viewBox="0 0 24 24"
                >
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                </svg>
              </button>
            )}
            {category.icon_url ? (
              <ResponsiveImage 
                sizes="40px"
                fullResolution={false}
                src={resolveImageUrl(category.icon_url)} 
                alt={category.name}
                className="w-10 h-10 object-contain rounded-lg border border-dark-600"
              />
            ) : (
              <div className="w-10 h-10 bg-dark-700 rounded-lg border border-dark-600 flex items-center justify-center">
                <FolderTree className="w-5 h-5 text-dark-500" />
              </div>
            )}
          </div>
        </td>
        <td className="px-3 sm:px-6 py-3 sm:py-4">
          <div className="font-medium text-dark-50">{category.name}</div>
          <div className="text-xs text-dark-400 mt-1">Order: {category.display_order}</div>
        </td>
        <td className="px-3 sm:px-6 py-3 sm:py-4">
          <code className="text-xs sm:text-sm text-dark-300 bg-dark-700 px-2 py-1 rounded">/{category.slug}</code>
        </td>
        <td className="px-3 sm:px-6 py-3 sm:py-4">
          <div className="text-xs sm:text-sm text-dark-300 line-clamp-2 max-w-md">
            {category.description || <span className="text-dark-500 italic">No description</span>}
          </div>
        </td>
        <td className="px-3 sm:px-6 py-3 sm:py-4">
          {hasSubcategories ? (
            <span className="inline-flex items-center gap-1 px-2.5 py-1 bg-primary-900/30 border border-primary-800 text-primary-400 text-xs rounded-md font-medium">
              <FolderTree className="w-3 h-3" />
              {getSubcategoryCount(category)}
            </span>
          ) : (
            <span className="text-dark-500 text-xs">None</span>
          )}
        </td>
        <td className="px-3 sm:px-6 py-3 sm:py-4">
          <span className={`inline-flex items-center px-2.5 py-1 rounded-md text-xs font-medium ${
            category.is_active
              ? 'bg-green-900/30 border border-green-800 text-green-400'
              : 'bg-red-900/30 border border-red-800 text-red-400'
          }`}>
            {category.is_active ? 'Active' : 'Inactive'}
          </span>
          <BaseCustomizerBadge value={category.base_customizer} />
        </td>
        <td className="px-3 sm:px-6 py-3 sm:py-4">
          <div className="flex items-center justify-end gap-2">
            <button
              onClick={() => handleCreateSubcategory(category)}
              className="px-3 py-1.5 text-xs text-green-400 hover:bg-green-900/20 border border-green-800/50 rounded-lg transition-colors"
              title="Add subcategory"
            >
              + Sub
            </button>
            <button
              onClick={() => handleEdit(category)}
              className="p-2 text-primary-400 hover:bg-primary-900/20 rounded-lg transition-colors"
              title="Edit category"
            >
              <Edit2 className="w-4 h-4" />
            </button>
            <DeleteGate>
            <button
              onClick={() => handleDelete(category.id)}
              className="p-2 text-red-400 hover:bg-red-900/20 rounded-lg transition-colors"
              title="Delete category"
            >
              <Trash2 className="w-4 h-4" />
            </button>
            </DeleteGate>
          </div>
        </td>
      </tr>
      {hasSubcategories && isExpanded && (
        <SortableContext items={category.subcategories.map((subcat) => childDragId(category.id, subcat))} strategy={verticalListSortingStrategy}>
          {category.subcategories.map((subcat, subIndex) => (
            <SortableSubcategoryRow
              key={childDragId(category.id, subcat)}
              subcat={subcat}
              parentId={category.id}
              index={subIndex}
              dragDisabled={dragDisabled}
              catSel={catSel}
              subSel={subSel}
              onEdit={handleEditSubcategory}
              onDelete={handleDeleteSubcategory}
            />
          ))}
        </SortableContext>
      )}
    </React.Fragment>
  );
}

/**
 * Category Management Component
 * Table-based category list with separate editor component
 */
const CategoryManagement = () => {
  const toast = useToast();
  const { refreshKeys } = useAdminRefresh();
  const [categories, setCategories] = useState([]);
  const [loading, setLoading] = useState(true);
  const navigate = useNavigate();
  const setUrlParams = useSetUrlParams();
  // Editor is URL-addressable: ?category=<id|new>, ?subcategory=<id> or
  // ?subcategory=new&parent=<categoryId> (categories and product subcategories are separate tables)
  const [categoryParam] = useUrlState('category', null);
  const [subcategoryParam] = useUrlState('subcategory', null);
  const [parentParam] = useUrlState('parent', null, { type: 'number' });
  const openedFromList = useRef(false);
  const [expandedCategories, setExpandedCategories] = useState(new Set());
  const [tab, setTab] = useUrlState('tab', 'active');
  const [permDeleteTarget, setPermDeleteTarget] = useState(null); // { type: 'category'|'subcategory', id, name }
  const [permDeleting, setPermDeleting] = useState(false);

  const handleTabChange = (newTab) => {
    setTab(newTab);
    setExpandedCategories(new Set());
  };

  useEffect(() => {
    fetchCategories();
  }, [refreshKeys.categories]);
  
  const fetchCategories = async () => {
    try {
      const response = await apiClient.get('/api/v1/admin/categories');
      setCategories(Array.isArray(response) ? response : []);
    } catch (error) {
      console.error('Failed to fetch categories:', error);
    } finally {
      setLoading(false);
    }
  };

  const EDITOR_KEYS = { category: null, subcategory: null, parent: null };
  const openEditor = (updates) => {
    openedFromList.current = true;
    setUrlParams({ ...EDITOR_KEYS, ...updates }, { push: true });
  };

  const handleEdit = (category) => {
    if (category.type === 'subcategory') openEditor({ subcategory: category.id });
    else openEditor({ category: category.id });
  };

  const handleCreate = () => {
    openEditor({ category: 'new' });
  };

  const handleBack = () => {
    if (openedFromList.current) {
      openedFromList.current = false;
      navigate(-1);
    } else {
      setUrlParams(EDITOR_KEYS);
    }
  };

  const handleSave = (message) => {
    handleBack();
    toast.success(message || (editingCategory?.id ? 'Category updated' : 'Category created'));
    fetchCategories();
  };
  
  const handleDelete = async (categoryId) => {
    const category = categories.find((c) => c.id === categoryId);
    if (!confirm(`Move "${category?.name}" to Archived? It will be hidden from the active list but can be restored or permanently deleted later.`)) return;
    try {
      await apiClient.delete(`/api/v1/admin/categories/${categoryId}`);
      toast.success('Category archived');
      await fetchCategories();
    } catch (error) {
      console.error('Failed to delete category:', error);
      toast.error(apiErrorText(error, 'Failed to delete category'));
    }
  };

  // A child is either a product subcategory or a nested category; each lives
  // in a different table, so route the request by its type.
  const handleDeleteSubcategory = async (subcategory) => {
    if (!confirm('Move this subcategory to Archived? It will be hidden from the active list but can be restored or permanently deleted later.')) return;
    const url = subcategory.type === 'category'
      ? `/api/v1/admin/categories/${subcategory.id}`
      : `/api/v1/admin/catalog/subcategories/${subcategory.id}`;
    try {
      await apiClient.delete(url);
      toast.success('Subcategory archived');
      await fetchCategories();
    } catch (error) {
      console.error('Failed to delete subcategory:', error);
      toast.error(apiErrorText(error, 'Failed to delete subcategory'));
    }
  };

  const handleRestoreCategory = async (categoryId) => {
    try {
      await apiClient.put(`/api/v1/admin/categories/${categoryId}`, { is_active: true });
      toast.success('Category restored');
      await fetchCategories();
    } catch (error) {
      console.error('Failed to restore category:', error);
      toast.error(apiErrorText(error, 'Failed to restore category'));
    }
  };

  const handleRestoreSubcategory = async (subcategoryId) => {
    try {
      await apiClient.put(`/api/v1/admin/catalog/subcategories/${subcategoryId}`, { is_active: true });
      toast.success('Subcategory restored');
      await fetchCategories();
    } catch (error) {
      console.error('Failed to restore subcategory:', error);
      toast.error(apiErrorText(error, 'Failed to restore subcategory'));
    }
  };

  const handlePermanentDelete = async () => {
    if (!permDeleteTarget) return;
    setPermDeleting(true);
    try {
      const url = permDeleteTarget.type === 'category'
        ? `/api/v1/admin/categories/${permDeleteTarget.id}?hard_delete=true`
        : `/api/v1/admin/catalog/subcategories/${permDeleteTarget.id}?hard_delete=true`;
      await apiClient.delete(url);
      toast.success(`${permDeleteTarget.type === 'category' ? 'Category' : 'Subcategory'} permanently deleted`);
      setPermDeleteTarget(null);
      await fetchCategories();
    } catch (error) {
      console.error('Failed to permanently delete:', error);
      toast.error(apiErrorText(error, 'Failed to permanently delete'));
    } finally {
      setPermDeleting(false);
    }
  };

  const editingCategory = useMemo(() => {
    if (categoryParam === 'new') return {};
    if (subcategoryParam === 'new') return parentParam != null ? { parent_id: parentParam } : null;
    const children = categories.flatMap((c) => c.subcategories || []);
    if (categoryParam != null) {
      const id = Number(categoryParam);
      return categories.find((c) => c.id === id)
        || children.find((c) => c.type === 'category' && c.id === id)
        || null;
    }
    if (subcategoryParam != null) {
      const id = Number(subcategoryParam);
      return children.find((c) => c.type !== 'category' && c.id === id) || null;
    }
    return null;
  }, [categories, categoryParam, subcategoryParam, parentParam]);

  // Locate the row being edited within the tree so the editor knows whether it
  // is a top-level category, a nested category, or a product subcategory.
  const editingChildEntry = editingCategory?.id
    ? categories
        .flatMap((c) => (c.subcategories || []).map((s) => ({ child: s, parent: c })))
        .find(({ child }) => child.id === editingCategory.id && child.type === editingCategory.type)
    : null;
  const parentCategoryForSubcategory = editingCategory?.parent_id != null && !editingCategory?.id
    ? categories.find((c) => c.id === editingCategory.parent_id)
    : editingChildEntry?.parent || null;
  // Nested categories are edited through the categories endpoint
  const isSubcategory = !!editingChildEntry && editingChildEntry.child.type !== 'category';

  const getSubcategoryCount = (category) => {
    return category.subcategories?.length || 0;
  };

  const getCategoryName = (categoryId) => {
    for (const c of categories) {
      if (c.id === categoryId) return c.name;
      const sub = c.subcategories?.find(s => s.id === categoryId);
      if (sub) return sub.name;
    }
    return 'N/A';
  };

  const toggleExpanded = (categoryId) => {
    setExpandedCategories(prev => {
      const newSet = new Set(prev);
      if (newSet.has(categoryId)) {
        newSet.delete(categoryId);
      } else {
        newSet.add(categoryId);
      }
      return newSet;
    });
  };

  const handleCreateSubcategory = (parentCategory) => {
    openEditor({ subcategory: 'new', parent: parentCategory.id });
  };

  const [sortBy, setSortBy] = useUrlState('sort', 'display_order');
  const [sortDir, setSortDir] = useUrlState('dir', 'asc');

  const allTopLevelCategories = useMemo(
    () => [...(categories || [])].filter(c => !c.parent_id).sort((a, b) => (a.display_order ?? 0) - (b.display_order ?? 0)),
    [categories]
  );

  // Active tab: only active top-level categories, each showing only its active subcategories
  const topLevelCategories = useMemo(
    () => allTopLevelCategories
      .filter(c => c.is_active)
      .map(c => ({ ...c, subcategories: (c.subcategories || []).filter(s => s.is_active) })),
    [allTopLevelCategories]
  );

  // Archived tab: flat list of every inactive category and inactive subcategory (regardless of parent status)
  const archivedItems = useMemo(() => {
    const items = [];
    for (const c of allTopLevelCategories) {
      if (!c.is_active) {
        items.push({ type: 'category', id: c.id, name: c.name, slug: c.slug, icon_url: c.icon_url, parentName: null, updated_at: c.updated_at });
      }
      for (const s of c.subcategories || []) {
        if (!s.is_active) {
          items.push({ type: s.type === 'category' ? 'category' : 'subcategory', id: s.id, name: s.name, slug: s.slug, icon_url: s.icon_url || null, parentName: c.name, updated_at: s.updated_at });
        }
      }
    }
    return items.sort((a, b) => a.name.localeCompare(b.name));
  }, [allTopLevelCategories]);

  const activeCount = useMemo(
    () => topLevelCategories.reduce((sum, c) => sum + 1 + (c.subcategories?.length || 0), 0),
    [topLevelCategories]
  );
  const archivedCount = archivedItems.length;

  const sortedTopLevel = useMemo(() => {
    if (sortBy === 'display_order') return topLevelCategories;
    return [...topLevelCategories].sort((a, b) => compareValues(a[sortBy], b[sortBy], sortDir));
  }, [topLevelCategories, sortBy, sortDir]);

  const handleSort = useCallback((key) => {
    setSortBy(key);
    setSortDir((d) => (key === sortBy ? (d === 'asc' ? 'desc' : 'asc') : 'asc'));
  }, [sortBy, setSortBy, setSortDir]);

  const dragDisabled = sortBy !== 'display_order';

  // Categories (incl. nested ones) and product subcategories are separate
  // tables, so each gets its own selection and bulk bar. Only rows on screen
  // (expanded children, current tab) can be selected.
  const visibleChildren = useMemo(
    () => sortedTopLevel.filter((c) => expandedCategories.has(c.id)).flatMap((c) => c.subcategories || []),
    [sortedTopLevel, expandedCategories]
  );
  const categoryRows = useMemo(
    () => (tab === 'archived'
      ? archivedItems.filter((i) => i.type === 'category')
      // Table order (each parent, then its open nested categories) so
      // shift-click ranges match what's on screen
      : sortedTopLevel.flatMap((c) => [
          c,
          ...(expandedCategories.has(c.id) ? (c.subcategories || []).filter((s) => s.type === 'category') : []),
        ])),
    [tab, archivedItems, sortedTopLevel, expandedCategories]
  );
  const subcategoryRows = useMemo(
    () => (tab === 'archived'
      ? archivedItems.filter((i) => i.type === 'subcategory')
      : visibleChildren.filter((c) => c.type !== 'category')),
    [tab, archivedItems, visibleChildren]
  );
  const catSel = useBulkSelection(categoryRows);
  const subSel = useBulkSelection(subcategoryRows);
  useExclusiveSelections(catSel, subSel);

  const statusAction = tab === 'archived'
    ? { label: 'Restore', changes: { is_active: true } }
    : { label: 'Archive', changes: { is_active: false }, tone: 'danger' };
  const categoryBulkActions = [
    statusAction,
    idAction('Move under', 'parent_id', allTopLevelCategories, { none: 'Top level' }),
  ];
  const subcategoryBulkActions = [
    statusAction,
    idAction('Move to category', 'category_id', allTopLevelCategories),
  ];

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  const handleReorder = useCallback(
    async (ordered) => {
      const order = ordered.map((cat, index) => ({ id: cat.id, display_order: index }));
      try {
        await apiClient.post('/api/v1/admin/categories/reorder', { order });
        toast.success('Display order updated');
        fetchCategories();
      } catch (err) {
        toast.error(apiErrorText(err, 'Failed to update order'));
        throw err;
      }
    },
    [fetchCategories, toast]
  );

  const handleReorderChildren = useCallback(
    async (categoryId, ordered) => {
      const order = ordered.map((item, index) => ({
        id: item.id,
        type: item.type === 'category' ? 'category' : 'subcategory',
        display_order: index,
      }));
      try {
        await apiClient.post(`/api/v1/admin/categories/${categoryId}/children/reorder`, { order });
        toast.success('Display order updated');
        fetchCategories();
      } catch (err) {
        toast.error(apiErrorText(err, 'Failed to update order'));
        throw err;
      }
    },
    [fetchCategories, toast]
  );

  const collisionDetection = useCallback((args) => {
    const group = dragGroup(args.active.id);
    return closestCenter({
      ...args,
      droppableContainers: args.droppableContainers.filter(
        (container) => dragGroup(container.id) === group
      ),
    });
  }, []);

  const onDragEnd = useCallback(
    (event) => {
      if (sortBy !== 'display_order') return;
      const { active, over } = event;
      if (!over || active.id === over.id) return;
      const activeId = String(active.id);
      const overId = String(over.id);
      if (activeId.startsWith('child-')) {
        if (dragGroup(activeId) !== dragGroup(overId)) return;
        const parent = sortedTopLevel.find((c) =>
          (c.subcategories || []).some((s) => childDragId(c.id, s) === activeId)
        );
        if (!parent) return;
        const children = parent.subcategories || [];
        const oldIndex = children.findIndex((s) => childDragId(parent.id, s) === activeId);
        const newIndex = children.findIndex((s) => childDragId(parent.id, s) === overId);
        if (oldIndex === -1 || newIndex === -1) return;
        const reordered = arrayMove(children, oldIndex, newIndex);
        const ranks = new Map(reordered.map((s, i) => [childDragId(parent.id, s), i]));
        setCategories((prev) => prev.map((c) => {
          if (c.id !== parent.id) return c;
          const subcategories = (c.subcategories || []).map((s) => (
            ranks.has(childDragId(c.id, s))
              ? { ...s, display_order: ranks.get(childDragId(c.id, s)) }
              : s
          ));
          subcategories.sort(
            (a, b) => (a.display_order ?? 0) - (b.display_order ?? 0)
              || String(a.name || '').localeCompare(String(b.name || ''))
          );
          return { ...c, subcategories };
        }));
        handleReorderChildren(parent.id, reordered).catch(() => fetchCategories());
        return;
      }
      const oldIndex = sortedTopLevel.findIndex(c => String(c.id) === activeId);
      const newIndex = sortedTopLevel.findIndex(c => String(c.id) === overId);
      if (oldIndex === -1 || newIndex === -1) return;
      const reordered = arrayMove(topLevelCategories, oldIndex, newIndex);
      setCategories(prev => {
        const topLevel = prev.filter(c => !c.parent_id);
        const reordered = arrayMove(topLevel, oldIndex, newIndex);
        return reordered.map((c, i) => ({ ...c, display_order: i }));
      });
      handleReorder(reordered).catch(() => fetchCategories());
    },
    [sortBy, topLevelCategories, sortedTopLevel, handleReorder, handleReorderChildren, fetchCategories]
  );

  if (loading && (categoryParam != null || subcategoryParam != null) && editingCategory === null) {
    return <div className="py-20 text-center text-sm text-dark-300">Loading category…</div>;
  }

  if (editingCategory !== null) {
    return (
      <CategoryEditor
        key={`${editingCategory?.id ?? 'new'}-${editingCategory?.parent_id ?? ''}-${isSubcategory}`}
        category={editingCategory.id ? editingCategory : null}
        categories={categories}
        parentCategory={parentCategoryForSubcategory}
        isSubcategory={isSubcategory}
        onBack={handleBack}
        onSave={handleSave}
      />
    );
  }

  return (
    <AdminPage>
      <AdminPageHeader
        eyebrow="Products"
        title="Categories"
        description="Drag categories, then expand one and drag its subcategories. That order is the catalog Recommended sort."
        actions={
          <Button
            onClick={handleCreate}
            className="bg-primary-600 hover:bg-primary-500 px-6 py-3"
          >
            + Add Category
          </Button>
        }
      />

      <StatusTabs tab={tab} onChange={handleTabChange} activeCount={activeCount} archivedCount={archivedCount} />

      {/* Content */}
      <Card className="bg-dark-800 border-dark-700">
        {loading ? (
          <div className="flex flex-col items-center justify-center py-20">
            <div className="w-12 h-12 border-4 border-dark-600 border-t-primary-500 rounded-full animate-spin mb-4" />
            <p className="text-dark-400">Loading categories...</p>
          </div>
        ) : categories.length === 0 ? (
          <div className="text-center py-20">
            <FolderTree className="w-16 h-16 text-dark-600 mx-auto mb-4" />
            <h3 className="text-lg font-semibold text-dark-400 mb-2">No categories yet</h3>
            <p className="text-dark-500 mb-6">Get started by creating your first product category</p>
            <Button
              onClick={handleCreate}
              className="bg-primary-600 hover:bg-primary-500"
            >
              Create First Category
            </Button>
          </div>
        ) : tab === 'archived' ? (
          archivedItems.length === 0 ? (
            <div className="text-center py-20">
              <FolderTree className="w-16 h-16 text-dark-600 mx-auto mb-4" />
              <h3 className="text-lg font-semibold text-dark-400 mb-2">Nothing archived</h3>
              <p className="text-dark-500">Deleted categories and subcategories will show up here.</p>
            </div>
          ) : (
            <div className="overflow-x-auto -mx-4 sm:mx-0">
              <table className="w-full min-w-[700px]">
                <thead>
                  <tr className="border-b border-dark-700">
                    <th className="px-2 sm:px-3 py-3 sm:py-4 w-0"><SelectAllCheckbox selection={catSel} label="Select all archived categories" /></th>
                    <th className="text-left px-3 sm:px-6 py-3 sm:py-4 text-xs sm:text-sm font-semibold text-dark-200">Type</th>
                    <th className="text-left px-3 sm:px-6 py-3 sm:py-4 text-xs sm:text-sm font-semibold text-dark-200">Name</th>
                    <th className="text-left px-3 sm:px-6 py-3 sm:py-4 text-xs sm:text-sm font-semibold text-dark-200">Slug</th>
                    <th className="text-left px-3 sm:px-6 py-3 sm:py-4 text-xs sm:text-sm font-semibold text-dark-200">Parent Category</th>
                    <th className="text-right px-3 sm:px-6 py-3 sm:py-4 text-xs sm:text-sm font-semibold text-dark-200">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-dark-700">
                  {archivedItems.map((item) => (
                    <tr key={`${item.type}-${item.id}`} className="hover:bg-dark-750 transition-colors">
                      <td className="px-2 sm:px-3 py-3 sm:py-4">
                        <RowCheckbox selection={item.type === 'category' ? catSel : subSel} id={item.id} label={`Select ${item.name}`} />
                      </td>
                      <td className="px-3 sm:px-6 py-3 sm:py-4">
                        <span className="inline-flex items-center px-2 py-0.5 rounded text-xs font-medium bg-dark-700 text-dark-300 border border-dark-600">
                          {item.type === 'category' ? 'Category' : 'Subcategory'}
                        </span>
                      </td>
                      <td className="px-3 sm:px-6 py-3 sm:py-4">
                        <div className="flex items-center gap-2">
                          {item.icon_url ? (
                            <ResponsiveImage sizes="32px" fullResolution={false} src={resolveImageUrl(item.icon_url)} alt={item.name} className="w-8 h-8 object-contain rounded-lg border border-dark-600" />
                          ) : (
                            <div className="w-8 h-8 bg-dark-700 rounded-lg border border-dark-600 flex items-center justify-center">
                              <FolderTree className="w-4 h-4 text-dark-500" />
                            </div>
                          )}
                          <span className="font-medium text-dark-50">{item.name}</span>
                        </div>
                      </td>
                      <td className="px-3 sm:px-6 py-3 sm:py-4">
                        <code className="text-xs sm:text-sm text-dark-300 bg-dark-700 px-2 py-1 rounded">/{item.slug}</code>
                      </td>
                      <td className="px-3 sm:px-6 py-3 sm:py-4 text-sm text-dark-300">
                        {item.parentName || <span className="text-dark-600">—</span>}
                      </td>
                      <td className="px-3 sm:px-6 py-3 sm:py-4">
                        <div className="flex items-center justify-end gap-2">
                          <button
                            onClick={() => (item.type === 'category' ? handleRestoreCategory(item.id) : handleRestoreSubcategory(item.id))}
                            className="p-2 text-green-400 hover:bg-green-900/20 rounded-lg transition-colors"
                            title="Restore"
                          >
                            <RotateCcw className="w-4 h-4" />
                          </button>
                          <DeleteGate permanent>
                          <button
                            onClick={() => setPermDeleteTarget(item)}
                            className="p-2 text-red-400 hover:bg-red-900/20 rounded-lg transition-colors"
                            title="Delete permanently"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                          </DeleteGate>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : (
          <div className="overflow-x-auto -mx-4 sm:mx-0">
            <DndContext sensors={sensors} collisionDetection={collisionDetection} onDragEnd={onDragEnd}>
              <table className="w-full min-w-[800px]">
                <thead>
                  <tr className="border-b border-dark-700">
                    <th className="px-2 sm:px-3 py-3 sm:py-4 w-0"><SelectAllCheckbox selection={catSel} label="Select all categories" /></th>
                    <SortableTh label="Order" sortKey="display_order" activeSortBy={sortBy} sortDir={sortDir} onSort={handleSort} className="text-left px-2 sm:px-3 py-3 sm:py-4 text-xs sm:text-sm font-semibold text-dark-200 w-0" />
                    <th className="text-left px-3 sm:px-6 py-3 sm:py-4 text-xs sm:text-sm font-semibold text-dark-200">Icon</th>
                    <SortableTh label="Name" sortKey="name" activeSortBy={sortBy} sortDir={sortDir} onSort={handleSort} className="text-left px-3 sm:px-6 py-3 sm:py-4 text-xs sm:text-sm font-semibold text-dark-200" />
                    <SortableTh label="Slug" sortKey="slug" activeSortBy={sortBy} sortDir={sortDir} onSort={handleSort} className="text-left px-3 sm:px-6 py-3 sm:py-4 text-xs sm:text-sm font-semibold text-dark-200" />
                    <SortableTh label="Description" sortKey="description" activeSortBy={sortBy} sortDir={sortDir} onSort={handleSort} className="text-left px-3 sm:px-6 py-3 sm:py-4 text-xs sm:text-sm font-semibold text-dark-200" />
                    <th className="text-left px-3 sm:px-6 py-3 sm:py-4 text-xs sm:text-sm font-semibold text-dark-200">Subcategories</th>
                    <SortableTh label="Status" sortKey="is_active" activeSortBy={sortBy} sortDir={sortDir} onSort={handleSort} className="text-left px-3 sm:px-6 py-3 sm:py-4 text-xs sm:text-sm font-semibold text-dark-200" />
                    <th className="text-right px-3 sm:px-6 py-3 sm:py-4 text-xs sm:text-sm font-semibold text-dark-200">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-dark-700">
                  <SortableContext items={sortedTopLevel.map(c => String(c.id))} strategy={verticalListSortingStrategy}>
                    {sortedTopLevel.map((category, index) => (
                      <SortableCategoryRow
                        key={category.id}
                        category={category}
                        index={index}
                        isExpanded={expandedCategories.has(category.id)}
                        hasSubcategories={getSubcategoryCount(category) > 0}
                        onToggle={toggleExpanded}
                        getSubcategoryCount={getSubcategoryCount}
                        getCategoryName={getCategoryName}
                        handleEdit={handleEdit}
                        handleDelete={handleDelete}
                        handleCreateSubcategory={handleCreateSubcategory}
                        handleEditSubcategory={handleEdit}
                        handleDeleteSubcategory={handleDeleteSubcategory}
                        expandedCategories={expandedCategories}
                        dragDisabled={dragDisabled}
                        catSel={catSel}
                        subSel={subSel}
                      />
                    ))}
                  </SortableContext>
                </tbody>
              </table>
            </DndContext>
          </div>
        )}
      </Card>

      <BulkActionBar
        selection={catSel} permanentDelete={{ isRetired: retiredBy(categoryRows) }}
        resource="categories"
        noun="category"
        actions={categoryBulkActions}
        onDone={fetchCategories}
      />
      <BulkActionBar
        selection={subSel} permanentDelete={{ isRetired: retiredBy(subcategoryRows) }}
        resource="subcategories"
        noun="subcategory"
        actions={subcategoryBulkActions}
        onDone={fetchCategories}
      />

      <PermanentDeleteModal
        isOpen={!!permDeleteTarget}
        onClose={() => setPermDeleteTarget(null)}
        onConfirm={handlePermanentDelete}
        itemLabel={permDeleteTarget?.type === 'subcategory' ? 'subcategory' : 'category'}
        itemName={permDeleteTarget?.name}
        isLoading={permDeleting}
      />
    </AdminPage>
  );
};

export default CategoryManagement;
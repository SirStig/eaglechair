import { useState } from 'react';
import Card from '../../ui/Card';
import Button from '../../ui/Button';
import apiClient from '../../../config/apiClient';
import { slugify } from '../../../utils/slugify';
import { AdminPage, AdminPageHeader } from '../ui/AdminPage';
import { categoryPublicView } from '../ui/viewOnSite';
import ImagePickerField from '../media/ImagePickerField';
import { SPEC_PROFILES } from '../../../utils/specSymbols';
import { FieldError, useFormFeedback } from '../formFeedback.jsx';
import { requiredErrors } from '../formFeedback';

/**
 * Category Editor Component
 * Separate component for editing/creating categories with image upload
 */
const CategoryEditor = ({ category, categories, parentCategory, isSubcategory, onBack, onSave }) => {
  const subcategoryMode = isSubcategory || (parentCategory && !category);
  const categoriesList = Array.isArray(categories) ? categories : [];
  const [formData, setFormData] = useState(() => {
    if (subcategoryMode) {
      return {
        name: category?.name || '',
        slug: category?.slug || '',
        description: category?.description || '',
        display_order: category?.display_order ?? 0,
        is_active: category?.is_active !== false,
        spec_profile: category?.spec_profile || null,
        base_customizer: category?.base_customizer ?? null,
        category_id: (parentCategory?.id != null ? parentCategory.id : category?.category_id) ?? null
      };
    }
    return {
      name: category?.name || '',
      slug: category?.slug || '',
      description: category?.description || '',
      parent_id: category?.parent_id || null,
      icon_url: category?.icon_url || '',
      banner_image_url: category?.banner_image_url || '',
      spec_profile: category?.spec_profile || null,
      base_customizer: category?.base_customizer ?? null,
      meta_title: category?.meta_title || '',
      meta_description: category?.meta_description || '',
      display_order: category?.display_order || 0,
      is_active: category?.is_active !== false
    };
  });
  const [saving, setSaving] = useState(false);
  const feedback = useFormFeedback();

  const handleChange = (field, value) => {
    feedback.clear(field);
    if (field === 'name') feedback.clear('slug');
    setFormData(prev => {
      const next = { ...prev, [field]: value };
      if (field === 'name') next.slug = slugify(value);
      return next;
    });
  };

  const renderImageControl = (field, label) => (
    <ImagePickerField
      value={formData[field]}
      onChange={(url) => handleChange(field, url)}
      subfolder="categories"
      label={label}
      objectFit="cover"
      previewClassName={field === 'icon_url' ? 'w-32 h-32' : 'w-full h-32'}
      disabled={saving}
    />
  );

  const handleSubmit = async (e) => {
    e.preventDefault();
    const labels = {
      name: subcategoryMode ? 'Subcategory name' : 'Category name',
      slug: 'Slug',
    };
    if (subcategoryMode) labels.category_id = 'Parent category';
    const errors = requiredErrors(formData, labels);
    if (Object.keys(errors).length) {
      feedback.reveal(errors);
      return;
    }
    setSaving(true);
    try {
      if (subcategoryMode) {
        const categoryId = formData.category_id ?? parentCategory?.id;
        const payload = {
          name: formData.name,
          slug: formData.slug,
          category_id: categoryId,
          description: formData.description || null,
          display_order: formData.display_order ?? 0,
          is_active: formData.is_active !== false,
          spec_profile: formData.spec_profile || null,
          base_customizer: formData.base_customizer ?? null
        };
        if (category?.id) {
          await apiClient.put(`/api/v1/admin/catalog/subcategories/${category.id}`, payload);
          onSave('Subcategory updated');
        } else {
          await apiClient.post('/api/v1/admin/catalog/subcategories', payload);
          onSave('Subcategory created');
        }
      } else {
        if (category) {
          await apiClient.put(`/api/v1/admin/categories/${category.id}`, formData);
        } else {
          await apiClient.post('/api/v1/admin/categories', formData);
        }
        onSave();
      }
    } catch (error) {
      console.error('Failed to save:', error);
      feedback.fail(error, ['name', 'slug', 'category_id', 'parent_id'], 'Failed to save');
    } finally {
      setSaving(false);
    }
  };

  return (
    <AdminPage>
      <AdminPageHeader
        eyebrow="Products"
        title={subcategoryMode
          ? (category ? `Edit ${String(category.name ?? '')}` : `New Subcategory${parentCategory ? ` under ${String(parentCategory.name ?? '')}` : ''}`)
          : (category ? `Edit ${String(category.name ?? '')}` : 'New Category')}
        description={subcategoryMode
          ? (category ? 'Update subcategory details' : 'Add a new subcategory under this category')
          : (category ? 'Update category details and images' : 'Add a new product category')}
        onBack={onBack}
        backDisabled={saving}
        backLabel="Back to Categories"
        view={categoryPublicView({
          category,
          parent: parentCategory,
          isSubcategory: subcategoryMode,
        })}
      />

      {/* Form */}
      <form ref={feedback.formRef} noValidate onSubmit={handleSubmit}>
        <Card className="bg-dark-800 border-dark-700">
          <div className="space-y-6">
            {/* Basic Information */}
            <div>
              <h3 className="text-lg font-semibold text-dark-50 mb-4 pb-2 border-b border-dark-600">
                Basic Information
              </h3>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-dark-200 mb-2">
                    {subcategoryMode ? 'Subcategory Name' : 'Category Name'} *
                  </label>
                    <input
                    type="text"
                    value={formData.name ?? ''}
                    onChange={(e) => handleChange('name', e.target.value)}
                    {...feedback.propsFor('name', 'w-full px-4 py-2 bg-dark-700 border border-dark-600 rounded-lg text-dark-50 focus:border-primary-500 focus:ring-1 focus:ring-primary-500 outline-none transition-all')}
                    placeholder={subcategoryMode ? 'e.g., Office Chairs' : 'e.g., Chairs'}
                  />
                  <FieldError id="name" error={feedback.errors.name} />
                </div>
                <div>
                  <label className="block text-sm font-medium text-dark-200 mb-2">
                    Slug *
                  </label>
                    <input
                    type="text"
                    value={formData.slug ?? ''}
                    onChange={(e) => handleChange('slug', e.target.value)}
                    {...feedback.propsFor('slug', 'w-full px-4 py-2 bg-dark-700 border border-dark-600 rounded-lg text-dark-50 font-mono focus:border-primary-500 focus:ring-1 focus:ring-primary-500 outline-none transition-all')}
                    placeholder="chairs"
                  />
                  <FieldError id="slug" error={feedback.errors.slug} />
                </div>
              </div>
            </div>

            {/* Description */}
            <div>
              <label className="block text-sm font-medium text-dark-200 mb-2">
                Description
              </label>
              <textarea
                value={formData.description ?? ''}
                onChange={(e) => handleChange('description', e.target.value)}
                rows={3}
                className="w-full px-4 py-2 bg-dark-700 border border-dark-600 rounded-lg text-dark-50 focus:border-primary-500 focus:ring-1 focus:ring-primary-500 outline-none transition-all"
                placeholder="Brief description of this category"
              />
            </div>

            {!subcategoryMode && (
              <>
                <div>
                  <h3 className="text-lg font-semibold text-dark-50 mb-4 pb-2 border-b border-dark-600">
                    Images
                  </h3>
                  <div className="grid grid-cols-2 gap-6">
                    {renderImageControl('icon_url', 'Icon Image')}
                    {renderImageControl('banner_image_url', 'Banner Image')}
                  </div>
                  <p className="text-xs text-dark-400 mt-2">
                    Icon: Square image for category display. Banner: Wide banner for category header.
                  </p>
                </div>
                <div>
                  <h3 className="text-lg font-semibold text-dark-50 mb-4 pb-2 border-b border-dark-600">
                    SEO
                  </h3>
                  <div className="space-y-4">
                    <div>
                      <label className="block text-sm font-medium text-dark-200 mb-2">
                        Meta Title
                      </label>
                      <input
                        type="text"
                        value={formData.meta_title ?? ''}
                        onChange={(e) => handleChange('meta_title', e.target.value)}
                        className="w-full px-4 py-2 bg-dark-700 border border-dark-600 rounded-lg text-dark-50 focus:border-primary-500 focus:ring-1 focus:ring-primary-500 outline-none transition-all"
                        placeholder="SEO title for search engines"
                      />
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-dark-200 mb-2">
                        Meta Description
                      </label>
                      <textarea
                        value={formData.meta_description ?? ''}
                        onChange={(e) => handleChange('meta_description', e.target.value)}
                        rows={2}
                        className="w-full px-4 py-2 bg-dark-700 border border-dark-600 rounded-lg text-dark-50 focus:border-primary-500 focus:ring-1 focus:ring-primary-500 outline-none transition-all"
                        placeholder="SEO description for search engines"
                      />
                    </div>
                  </div>
                </div>
              </>
            )}

            {/* Settings */}
            <div>
              <h3 className="text-lg font-semibold text-dark-50 mb-4 pb-2 border-b border-dark-600">
                Settings
              </h3>
              <div className="grid grid-cols-2 gap-4">
                {subcategoryMode ? (
                  <div>
                    <label htmlFor="category_id" className="block text-sm font-medium text-dark-200 mb-2">
                      Parent Category *
                    </label>
                    <select
                      value={formData.category_id ?? ''}
                      onChange={(e) => handleChange('category_id', e.target.value ? parseInt(e.target.value) : null)}
                      {...feedback.propsFor('category_id', 'w-full px-4 py-2 bg-dark-700 border border-dark-600 rounded-lg text-dark-50 focus:border-primary-500 focus:ring-1 focus:ring-primary-500 outline-none transition-all')}
                    >
                      <option value="">Select parent</option>
                      {categoriesList.filter((cat) => !cat.parent_id).map((cat) => (
                        <option key={cat.id} value={cat.id}>{String(cat.name ?? '')}</option>
                      ))}
                    </select>
                    <FieldError id="category_id" error={feedback.errors.category_id} />
                  </div>
                ) : (
                  <div>
                    <label className="block text-sm font-medium text-dark-200 mb-2">
                      Parent Category
                    </label>
                    <select
                      value={formData.parent_id || ''}
                      onChange={(e) => handleChange('parent_id', e.target.value ? parseInt(e.target.value) : null)}
                      className="w-full px-4 py-2 bg-dark-700 border border-dark-600 rounded-lg text-dark-50 focus:border-primary-500 focus:ring-1 focus:ring-primary-500 outline-none transition-all"
                    >
                      <option value="">None (Top-level category)</option>
                      {categoriesList.filter((cat) => !cat.parent_id && cat.id !== category?.id).map((cat) => (
                        <option key={cat.id} value={cat.id}>{String(cat.name ?? '')}</option>
                      ))}
                    </select>
                  </div>
                )}
                <div>
                  <label className="block text-sm font-medium text-dark-200 mb-2">
                    Display Order
                  </label>
                  <input
                    type="number"
                    value={Number(formData.display_order) || 0}
                    onChange={(e) => handleChange('display_order', parseInt(e.target.value) || 0)}
                    className="w-full px-4 py-2 bg-dark-700 border border-dark-600 rounded-lg text-dark-50 focus:border-primary-500 focus:ring-1 focus:ring-primary-500 outline-none transition-all"
                    min="0"
                  />
                </div>
                <div className="col-span-2">
                  <label className="block text-sm font-medium text-dark-200 mb-2">
                    Spec Symbols
                  </label>
                  <select
                    value={formData.spec_profile || ''}
                    onChange={(e) => handleChange('spec_profile', e.target.value || null)}
                    className="w-full px-4 py-2 bg-dark-700 border border-dark-600 rounded-lg text-dark-50 focus:border-primary-500 focus:ring-1 focus:ring-primary-500 outline-none transition-all"
                  >
                    <option value="">
                      {subcategoryMode || formData.parent_id ? 'Inherit from parent category' : 'None (text labels only)'}
                    </option>
                    {SPEC_PROFILES.map((profile) => (
                      <option key={profile.value} value={profile.value}>{profile.label}</option>
                    ))}
                  </select>
                  <p className="mt-1 text-xs text-dark-300">
                    Which catalog dimension symbols product pages show for products in this {subcategoryMode ? 'subcategory' : 'category'}.
                  </p>
                </div>
                <div className="col-span-2">
                  <label htmlFor="base_customizer" className="block text-sm font-medium text-dark-200 mb-2">
                    Barstool base customizer
                  </label>
                  <select
                    id="base_customizer"
                    value={formData.base_customizer === true ? 'true' : formData.base_customizer === false && (subcategoryMode || formData.parent_id) ? 'false' : ''}
                    onChange={(e) => handleChange('base_customizer', e.target.value === '' ? null : e.target.value === 'true')}
                    className="w-full px-4 py-2 bg-dark-700 border border-dark-600 rounded-lg text-dark-50 focus:border-primary-500 focus:ring-1 focus:ring-primary-500 outline-none transition-all"
                  >
                    <option value="">
                      {subcategoryMode || formData.parent_id ? 'Inherit from parent category' : 'Off'}
                    </option>
                    <option value="true">On: products here offer “Change the base”</option>
                    {(subcategoryMode || formData.parent_id) && <option value="false">Off for this {subcategoryMode ? 'subcategory' : 'category'}</option>}
                  </select>
                  <p className="mt-1 text-xs text-dark-300">
                    Products in this {subcategoryMode ? 'subcategory' : 'category'} get a “Change the base” button that opens the barstool customizer with every active base. Bases and per-product exceptions are managed under Products → Barstools.
                  </p>
                </div>
              </div>

              <div className="flex gap-6 mt-4">
                <label className="flex items-center gap-2 px-4 py-2 bg-dark-700 border border-dark-600 rounded-lg cursor-pointer hover:border-dark-500 transition-colors">
                  <input
                    type="checkbox"
                    checked={formData.is_active}
                    onChange={(e) => handleChange('is_active', e.target.checked)}
                    className="w-4 h-4 rounded bg-dark-600 border-dark-500 text-primary-500 focus:ring-2 focus:ring-primary-500"
                  />
                  <span className="text-sm text-dark-200 font-medium">Active</span>
                </label>
              </div>
            </div>
          </div>
        </Card>

        {/* Action Buttons */}
        <div className="flex justify-end gap-3 mt-6">
          <Button
            type="button"
            onClick={onBack}
            disabled={saving}
            className="bg-dark-600 hover:bg-dark-500 text-dark-200 px-6 py-3"
          >
            Cancel
          </Button>
          <Button
            type="submit"
            disabled={saving || !formData.name || !formData.slug}
            className="bg-primary-600 hover:bg-primary-500 px-6 py-3"
          >
            {saving ? 'Saving...' : subcategoryMode ? (category ? 'Update Subcategory' : 'Create Subcategory') : (category ? 'Update Category' : 'Create Category')}
          </Button>
        </div>
      </form>
    </AdminPage>
  );
};

export default CategoryEditor;

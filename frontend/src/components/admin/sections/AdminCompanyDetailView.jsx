import { useState, useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import Card from '../../ui/Card';
import Button from '../../ui/Button';
import Input from '../../ui/Input';
import apiClient from '../../../config/apiClient';
import { useToast } from '../../../contexts/ToastContext';
import { FieldError } from '../formFeedback.jsx';
import { apiErrorText, fieldErrorsFromApi, focusFirstInvalid, invalidInputClass, requiredErrors } from '../formFeedback';
import {
  Save,
  Edit2,
  X,
  Mail,
  Phone,
  MapPin,
  FileText,
  DollarSign,
  AlertCircle,
  CheckCircle,
  XCircle,
  Clock,
  Plus,
  Trash2,
} from 'lucide-react';
import { formatPrice } from '../../../utils/apiHelpers';
import { AdminPage, AdminPageHeader } from '../ui/AdminPage';
import RecordHistoryLink from '../RecordHistoryLink';
import DeleteGate from '../DeleteGate';

const COMPANY_FIELDS = [
  'company_name', 'legal_name', 'tax_id', 'industry', 'website',
  'rep_first_name', 'rep_last_name', 'rep_title', 'rep_email', 'rep_phone',
  'billing_address_line1', 'billing_address_line2', 'billing_city', 'billing_state', 'billing_zip', 'billing_country',
  'status', 'resale_certificate', 'credit_limit', 'payment_terms', 'admin_notes', 'pricing_tier_id',
];
const ADDRESS_FIELDS = ['label', 'line1', 'line2', 'city', 'state', 'zip', 'country'];

const AdminCompanyDetailView = ({ companyId, onBack, onUpdated }) => {
  const toast = useToast();
  const formRef = useRef(null);
  const addressRef = useRef(null);
  const [company, setCompany] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [formData, setFormData] = useState({});
  const [error, setError] = useState(null);
  const [fieldErrors, setFieldErrors] = useState({});
  const [pricingTiers, setPricingTiers] = useState([]);
  const [loadingTiers, setLoadingTiers] = useState(false);
  const [addressModalOpen, setAddressModalOpen] = useState(false);
  const [editingAddressId, setEditingAddressId] = useState(null);
  const [addressForm, setAddressForm] = useState({ label: '', line1: '', line2: '', city: '', state: '', zip: '', country: 'USA' });
  const [addressSaving, setAddressSaving] = useState(false);
  const [addressErrors, setAddressErrors] = useState({});

  useEffect(() => {
    if (companyId) {
      loadCompany();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companyId]);

  useEffect(() => {
    loadPricingTiers();
  }, []);

  const loadCompany = async () => {
    try {
      setLoading(true);
      setError(null);
      const data = await apiClient.get(`/api/v1/admin/companies/${companyId}`);
      setCompany(data);
      setFormData({
        // Company Information
        company_name: data.company_name || '',
        legal_name: data.legal_name || '',
        tax_id: data.tax_id || '',
        industry: data.industry || '',
        website: data.website || '',
        // Primary Contact/Representative
        rep_first_name: data.rep_first_name || '',
        rep_last_name: data.rep_last_name || '',
        rep_title: data.rep_title || '',
        rep_email: data.rep_email || '',
        rep_phone: data.rep_phone || '',
        // Business Address
        billing_address_line1: data.billing_address_line1 || '',
        billing_address_line2: data.billing_address_line2 || '',
        billing_city: data.billing_city || '',
        billing_state: data.billing_state || '',
        billing_zip: data.billing_zip || '',
        billing_country: data.billing_country || 'USA',
        // Account Status
        status: data.status || 'pending',
        is_verified: data.is_verified || false,
        is_active: data.is_active !== undefined ? data.is_active : true,
        email_verified_at: data.email_verified_at || null,
        // Business Details
        resale_certificate: data.resale_certificate || '',
        credit_limit: data.credit_limit || null,
        payment_terms: data.payment_terms || '',
        // Additional contacts
        additional_contacts: data.additional_contacts || null,
        // Notes
        admin_notes: data.admin_notes || '',
        // Pricing Tier
        pricing_tier_id: data.pricing_tier_id || null,
      });
    } catch (err) {
      console.error('Error loading company:', err);
      setError('Failed to load company. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const loadPricingTiers = async () => {
    try {
      setLoadingTiers(true);
      const response = await apiClient.get('/api/v1/admin/pricing-tiers', {
        params: { include_inactive: false }
      });
      setPricingTiers(response.items || []);
    } catch (error) {
      console.error('Failed to load pricing tiers:', error);
    } finally {
      setLoadingTiers(false);
    }
  };

  const clearCompanyField = (name) => {
    setFieldErrors((prev) => {
      if (!prev[name]) return prev;
      const next = { ...prev };
      delete next[name];
      return next;
    });
  };

  const setCompanyField = (name, value) => {
    clearCompanyField(name);
    setFormData((prev) => ({ ...prev, [name]: value }));
  };

  const handleSave = async () => {
    const missing = requiredErrors(formData, {
      company_name: 'Company name',
      rep_first_name: 'First name',
      rep_last_name: 'Last name',
      rep_email: 'Email',
      rep_phone: 'Phone',
    });
    if (Object.keys(missing).length) {
      setFieldErrors(missing);
      setError('Please fix the highlighted fields.');
      toast.error('Please fix the highlighted fields.');
      requestAnimationFrame(() => focusFirstInvalid(formRef.current));
      return;
    }
    try {
      setSaving(true);
      setError(null);
      setFieldErrors({});
      await apiClient.patch(`/api/v1/admin/companies/${companyId}`, formData);
      setIsEditing(false);
      await loadCompany();
      if (onUpdated) onUpdated();
    } catch (err) {
      console.error('Error saving company:', err);
      const text = apiErrorText(err, 'Failed to save company.');
      toast.error(text);
      setFieldErrors(fieldErrorsFromApi(err, COMPANY_FIELDS));
      requestAnimationFrame(() => focusFirstInvalid(formRef.current));
    } finally {
      setSaving(false);
    }
  };

  const openAddAddress = () => {
    setEditingAddressId(null);
    setAddressForm({ label: '', line1: '', line2: '', city: '', state: '', zip: '', country: 'USA' });
    setAddressErrors({});
    setAddressModalOpen(true);
  };

  const openEditAddress = (addr) => {
    setEditingAddressId(addr.id);
    setAddressForm({
      label: addr.label || '',
      line1: addr.line1 || '',
      line2: addr.line2 || '',
      city: addr.city || '',
      state: addr.state || '',
      zip: addr.zip || '',
      country: addr.country || 'USA',
    });
    setAddressErrors({});
    setAddressModalOpen(true);
  };

  const setAddressField = (name, value) => {
    setAddressErrors((prev) => {
      if (!prev[name]) return prev;
      const next = { ...prev };
      delete next[name];
      return next;
    });
    setAddressForm((prev) => ({ ...prev, [name]: value }));
  };

  const closeAddressModal = () => {
    setAddressModalOpen(false);
    setEditingAddressId(null);
  };

  const saveAddress = async () => {
    const missing = requiredErrors(addressForm, { line1: 'Address line 1', city: 'City', state: 'State', zip: 'ZIP' });
    if (Object.keys(missing).length) {
      setAddressErrors(missing);
      toast.error('Please fix the highlighted fields.');
      requestAnimationFrame(() => focusFirstInvalid(addressRef.current));
      return;
    }
    setAddressErrors({});
    try {
      setAddressSaving(true);
      if (editingAddressId) {
        await apiClient.put(`/api/v1/admin/companies/${companyId}/shipping-addresses/${editingAddressId}`, addressForm);
      } else {
        await apiClient.post(`/api/v1/admin/companies/${companyId}/shipping-addresses`, addressForm);
      }
      await loadCompany();
      closeAddressModal();
    } catch (err) {
      console.error('Error saving address:', err);
      const text = apiErrorText(err, 'Failed to save address.');
      toast.error(text);
      setAddressErrors(fieldErrorsFromApi(err, ADDRESS_FIELDS));
      requestAnimationFrame(() => focusFirstInvalid(addressRef.current));
    } finally {
      setAddressSaving(false);
    }
  };

  const deleteAddress = async (id) => {
    if (!window.confirm('Remove this shipping address?')) return;
    try {
      await apiClient.delete(`/api/v1/admin/companies/${companyId}/shipping-addresses/${id}`);
      await loadCompany();
    } catch (err) {
      console.error('Error deleting address:', err);
      toast.error(apiErrorText(err, 'Failed to delete address.'));
    }
  };

  const handleCancel = () => {
    setIsEditing(false);
    if (company) {
      setFormData({
        company_name: company.company_name || '',
        legal_name: company.legal_name || '',
        tax_id: company.tax_id || '',
        industry: company.industry || '',
        website: company.website || '',
        rep_first_name: company.rep_first_name || '',
        rep_last_name: company.rep_last_name || '',
        rep_title: company.rep_title || '',
        rep_email: company.rep_email || '',
        rep_phone: company.rep_phone || '',
        billing_address_line1: company.billing_address_line1 || '',
        billing_address_line2: company.billing_address_line2 || '',
        billing_city: company.billing_city || '',
        billing_state: company.billing_state || '',
        billing_zip: company.billing_zip || '',
        billing_country: company.billing_country || 'USA',
        status: company.status || 'pending',
        is_verified: company.is_verified || false,
        is_active: company.is_active !== undefined ? company.is_active : true,
        email_verified_at: company.email_verified_at || null,
        resale_certificate: company.resale_certificate || '',
        credit_limit: company.credit_limit || null,
        payment_terms: company.payment_terms || '',
        additional_contacts: company.additional_contacts || null,
        admin_notes: company.admin_notes || '',
        pricing_tier_id: company.pricing_tier_id || null,
      });
    }
    setError(null);
    setFieldErrors({});
  };

  const getStatusBadge = (status) => {
    const badges = {
      pending: { bg: 'bg-yellow-900/30', text: 'text-yellow-500', icon: Clock, label: 'Pending' },
      active: { bg: 'bg-green-900/30', text: 'text-green-500', icon: CheckCircle, label: 'Active' },
      suspended: { bg: 'bg-red-900/30', text: 'text-red-500', icon: XCircle, label: 'Suspended' },
      inactive: { bg: 'bg-dark-600', text: 'text-dark-400', icon: XCircle, label: 'Inactive' },
    };
    
    const badge = badges[status] || badges.pending;
    const Icon = badge.icon;
    
    return (
      <span className={`px-3 py-1 rounded-full text-xs font-medium ${badge.bg} ${badge.text} flex items-center gap-1.5 w-fit`}>
        <Icon className="w-3.5 h-3.5" />
        {badge.label}
      </span>
    );
  };

  const formatCurrency = (amount) => {
    if (!amount && amount !== 0) return 'N/A';
    return formatPrice(amount);
  };

  if (loading) {
    return (
      <AdminPage>
        <div className="flex items-center justify-center py-12">
          <div className="w-12 h-12 border-4 border-dark-600 border-t-accent-500 rounded-full animate-spin" />
        </div>
      </AdminPage>
    );
  }

  if (error && !company) {
    return (
      <AdminPage>
        <AdminPageHeader
          eyebrow="Sales"
          title="Company"
          onBack={onBack}
          backLabel="Back to Companies"
        />
        <Card>
          <div className="text-center py-8">
            <AlertCircle className="w-12 h-12 text-red-500 mx-auto mb-4" />
            <p className="text-red-500">{error}</p>
          </div>
        </Card>
      </AdminPage>
    );
  }

  return (
    <AdminPage>
      <AdminPageHeader
        eyebrow="Sales"
        title={company?.company_name || 'Company'}
        description="Company Details"
        onBack={onBack}
        backLabel="Back to Companies"
        actions={!isEditing ? (
          <div className="flex items-center gap-2">
            <RecordHistoryLink resourceType="companies" resourceId={company?.id} />
            {company?.id && (
              <Link
                to={`/admin/quotes?company=${company.id}`}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg px-3 text-sm text-dark-100 transition-colors hover:bg-dark-700 hover:text-dark-50"
              >
                <FileText className="h-4 w-4" aria-hidden="true" /> Quotes
              </Link>
            )}
            <Button onClick={() => setIsEditing(true)} className="flex items-center gap-2">
              <Edit2 className="w-4 h-4" />
              Edit
            </Button>
          </div>
        ) : (
          <div className="flex items-center gap-2">
            <Button variant="outline" onClick={handleCancel} className="flex items-center gap-2">
              <X className="w-4 h-4" />
              Cancel
            </Button>
            <Button onClick={handleSave} disabled={saving} className="flex items-center gap-2">
              <Save className="w-4 h-4" />
              {saving ? 'Saving...' : 'Save'}
            </Button>
          </div>
        )}
      />

      {error && (
        <Card>
          <div className="bg-red-900/20 border border-red-500/50 rounded-lg p-4 flex items-center gap-3">
            <AlertCircle className="w-5 h-5 text-red-500 flex-shrink-0" />
            <p className="text-red-500">{error}</p>
          </div>
        </Card>
      )}

      {/* Company Info */}
      <div ref={formRef} className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Main Details */}
        <div className="lg:col-span-2 space-y-6">
          {/* Company Information */}
          <Card>
            <h3 className="text-lg font-bold text-dark-50 mb-4">Company Information</h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {isEditing ? (
                <>
                  <div>
                    <label className="block text-sm font-medium text-dark-300 mb-2">Company Name *</label>
                    <Input
                      id="company_name"
                      error={fieldErrors.company_name}
                      value={formData.company_name}
                      onChange={(e) => setCompanyField('company_name', e.target.value)}
                      placeholder="Company Name"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-dark-300 mb-2">Legal Name</label>
                    <Input
                      id="legal_name"
                      error={fieldErrors.legal_name}
                      value={formData.legal_name || ''}
                      onChange={(e) => setCompanyField('legal_name', e.target.value)}
                      placeholder="Legal Name"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-dark-300 mb-2">Tax ID</label>
                    <Input
                      id="tax_id"
                      error={fieldErrors.tax_id}
                      value={formData.tax_id || ''}
                      onChange={(e) => setCompanyField('tax_id', e.target.value)}
                      placeholder="Tax ID / EIN"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-dark-300 mb-2">Industry</label>
                    <Input
                      id="industry"
                      error={fieldErrors.industry}
                      value={formData.industry || ''}
                      onChange={(e) => setCompanyField('industry', e.target.value)}
                      placeholder="Industry"
                    />
                  </div>
                  <div className="md:col-span-2">
                    <label className="block text-sm font-medium text-dark-300 mb-2">Website</label>
                    <Input
                      id="website"
                      type="url"
                      error={fieldErrors.website}
                      value={formData.website || ''}
                      onChange={(e) => setCompanyField('website', e.target.value)}
                      placeholder="https://example.com"
                    />
                  </div>
                </>
              ) : (
                <>
                  <div>
                    <p className="text-sm text-dark-400 mb-1">Company Name</p>
                    <p className="text-dark-50 font-medium">{company?.company_name || 'N/A'}</p>
                  </div>
                  <div>
                    <p className="text-sm text-dark-400 mb-1">Legal Name</p>
                    <p className="text-dark-50">{company?.legal_name || 'N/A'}</p>
                  </div>
                  <div>
                    <p className="text-sm text-dark-400 mb-1">Tax ID</p>
                    <p className="text-dark-50">{company?.tax_id || 'N/A'}</p>
                  </div>
                  <div>
                    <p className="text-sm text-dark-400 mb-1">Industry</p>
                    <p className="text-dark-50">{company?.industry || 'N/A'}</p>
                  </div>
                  <div className="md:col-span-2">
                    <p className="text-sm text-dark-400 mb-1">Website</p>
                    <p className="text-dark-50">
                      {company?.website ? (
                        <a href={company.website} target="_blank" rel="noopener noreferrer" className="text-accent-500 hover:underline">
                          {company.website}
                        </a>
                      ) : (
                        'N/A'
                      )}
                    </p>
                  </div>
                </>
              )}
            </div>
          </Card>

          {/* Contact Information */}
          <Card>
            <h3 className="text-lg font-bold text-dark-50 mb-4">Primary Contact</h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {isEditing ? (
                <>
                  <div>
                    <label className="block text-sm font-medium text-dark-300 mb-2">First Name *</label>
                    <Input
                      id="rep_first_name"
                      error={fieldErrors.rep_first_name}
                      value={formData.rep_first_name}
                      onChange={(e) => setCompanyField('rep_first_name', e.target.value)}
                      placeholder="First Name"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-dark-300 mb-2">Last Name *</label>
                    <Input
                      id="rep_last_name"
                      error={fieldErrors.rep_last_name}
                      value={formData.rep_last_name}
                      onChange={(e) => setCompanyField('rep_last_name', e.target.value)}
                      placeholder="Last Name"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-dark-300 mb-2">Title</label>
                    <Input
                      value={formData.rep_title || ''}
                      id="rep_title"
                      error={fieldErrors.rep_title}
                      onChange={(e) => setCompanyField('rep_title', e.target.value)}
                      placeholder="Job Title"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-dark-300 mb-2">Email *</label>
                    <Input
                      id="rep_email"
                      type="email"
                      error={fieldErrors.rep_email}
                      value={formData.rep_email}
                      onChange={(e) => setCompanyField('rep_email', e.target.value)}
                      placeholder="email@example.com"
                    />
                  </div>
                  <div className="md:col-span-2">
                    <label className="block text-sm font-medium text-dark-300 mb-2">Phone *</label>
                    <Input
                      id="rep_phone"
                      type="tel"
                      error={fieldErrors.rep_phone}
                      value={formData.rep_phone}
                      onChange={(e) => setCompanyField('rep_phone', e.target.value)}
                      placeholder="Phone Number"
                    />
                  </div>
                </>
              ) : (
                <>
                  <div>
                    <p className="text-sm text-dark-400 mb-1">Name</p>
                    <p className="text-dark-50 font-medium">
                      {company?.rep_first_name} {company?.rep_last_name}
                    </p>
                  </div>
                  <div>
                    <p className="text-sm text-dark-400 mb-1">Title</p>
                    <p className="text-dark-50">{company?.rep_title || 'N/A'}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Mail className="w-4 h-4 text-dark-400" />
                    <span className="text-sm text-dark-50">{company?.rep_email || 'N/A'}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <Phone className="w-4 h-4 text-dark-400" />
                    <span className="text-sm text-dark-50">{company?.rep_phone || 'N/A'}</span>
                  </div>
                </>
              )}
            </div>
          </Card>

          {/* Billing Address */}
          <Card>
            <h3 className="text-lg font-bold text-dark-50 mb-4 flex items-center gap-2">
              <MapPin className="w-5 h-5" />
              Billing Address
            </h3>
            {isEditing ? (
              <div className="space-y-3">
                <Input
                  id="billing_address_line1"
                  error={fieldErrors.billing_address_line1}
                  placeholder="Address Line 1"
                  value={formData.billing_address_line1 || ''}
                  onChange={(e) => setCompanyField('billing_address_line1', e.target.value)}
                />
                <Input
                  id="billing_address_line2"
                  error={fieldErrors.billing_address_line2}
                  placeholder="Address Line 2 (optional)"
                  value={formData.billing_address_line2 || ''}
                  onChange={(e) => setCompanyField('billing_address_line2', e.target.value)}
                />
                <div className="grid grid-cols-2 gap-2">
                  <Input
                    id="billing_city"
                    error={fieldErrors.billing_city}
                    placeholder="City"
                    value={formData.billing_city || ''}
                    onChange={(e) => setCompanyField('billing_city', e.target.value)}
                  />
                  <Input
                    id="billing_state"
                    error={fieldErrors.billing_state}
                    placeholder="State"
                    value={formData.billing_state || ''}
                    onChange={(e) => setCompanyField('billing_state', e.target.value)}
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <Input
                    id="billing_zip"
                    error={fieldErrors.billing_zip}
                    placeholder="ZIP"
                    value={formData.billing_zip || ''}
                    onChange={(e) => setCompanyField('billing_zip', e.target.value)}
                  />
                  <Input
                    id="billing_country"
                    error={fieldErrors.billing_country}
                    placeholder="Country"
                    value={formData.billing_country || 'USA'}
                    onChange={(e) => setCompanyField('billing_country', e.target.value)}
                  />
                </div>
              </div>
            ) : (
              <div className="space-y-2 text-sm text-dark-200">
                <p>{company?.billing_address_line1 || ''}</p>
                {company?.billing_address_line2 && <p>{company.billing_address_line2}</p>}
                <p>
                  {company?.billing_city || ''}, {company?.billing_state || ''} {company?.billing_zip || ''}
                </p>
                <p>{company?.billing_country || 'USA'}</p>
              </div>
            )}
          </Card>

          {/* Shipping Addresses */}
          <Card>
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-lg font-bold text-dark-50 flex items-center gap-2">
                <MapPin className="w-5 h-5" />
                Shipping Addresses
              </h3>
              <Button variant="outline" size="sm" onClick={openAddAddress} className="flex items-center gap-1">
                <Plus className="w-4 h-4" />
                Add
              </Button>
            </div>
            <div className="space-y-3">
              {(company?.shipping_addresses || []).length === 0 ? (
                <p className="text-dark-400 text-sm">No shipping addresses.</p>
              ) : (
                (company?.shipping_addresses || []).map((addr) => (
                  <div
                    key={addr.id}
                    className="flex items-start justify-between gap-4 p-3 rounded-lg bg-dark-700 border border-dark-600"
                  >
                    <div>
                      {addr.label && <p className="font-medium text-dark-100">{addr.label}</p>}
                      <p className="text-sm text-dark-300">
                        {addr.line1}
                        {addr.line2 ? `, ${addr.line2}` : ''} — {addr.city}, {addr.state} {addr.zip}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <Button variant="ghost" size="sm" onClick={() => openEditAddress(addr)}>Edit</Button>
                      <DeleteGate>
                      <Button variant="ghost" size="sm" onClick={() => deleteAddress(addr.id)} className="text-red-400 hover:text-red-300">
                        <Trash2 className="w-4 h-4" />
                      </Button>
                      </DeleteGate>
                    </div>
                  </div>
                ))
              )}
            </div>
            {addressModalOpen && (
              <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60" onClick={closeAddressModal}>
                <div ref={addressRef} className="bg-dark-700 border border-dark-600 rounded-lg shadow-xl max-w-md w-full p-6 space-y-4" onClick={e => e.stopPropagation()}>
                  <h3 className="text-lg font-semibold text-dark-50">{editingAddressId ? 'Edit' : 'Add'} Shipping Address</h3>
                  <Input id="label" placeholder="Label (e.g. Warehouse)" value={addressForm.label} error={addressErrors.label} onChange={(e) => setAddressField('label', e.target.value)} />
                  <Input id="line1" placeholder="Address Line 1 *" value={addressForm.line1} error={addressErrors.line1} onChange={(e) => setAddressField('line1', e.target.value)} />
                  <Input id="line2" placeholder="Address Line 2" value={addressForm.line2} error={addressErrors.line2} onChange={(e) => setAddressField('line2', e.target.value)} />
                  <div className="grid grid-cols-2 gap-2">
                    <Input id="city" placeholder="City *" value={addressForm.city} error={addressErrors.city} onChange={(e) => setAddressField('city', e.target.value)} />
                    <Input id="state" placeholder="State *" value={addressForm.state} error={addressErrors.state} onChange={(e) => setAddressField('state', e.target.value)} />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <Input id="zip" placeholder="ZIP *" value={addressForm.zip} error={addressErrors.zip} onChange={(e) => setAddressField('zip', e.target.value)} />
                    <Input id="country" placeholder="Country" value={addressForm.country} error={addressErrors.country} onChange={(e) => setAddressField('country', e.target.value)} />
                  </div>
                  <div className="flex justify-end gap-2 pt-2">
                    <Button variant="outline" onClick={closeAddressModal}>Cancel</Button>
                    <Button variant="primary" onClick={saveAddress} disabled={addressSaving}>{addressSaving ? 'Saving...' : 'Save'}</Button>
                  </div>
                </div>
              </div>
            )}
          </Card>
        </div>

        {/* Sidebar */}
        <div className="space-y-6">
          {/* Account Status */}
          <Card>
            <h3 className="text-lg font-bold text-dark-50 mb-4">Account Status</h3>
            <div className="space-y-4">
              {isEditing ? (
                <>
                  <div>
                    <label className="block text-sm font-medium text-dark-300 mb-2">Status</label>
                    <select
                      id="status"
                      value={formData.status}
                      aria-invalid={fieldErrors.status ? true : undefined}
                      aria-describedby={fieldErrors.status ? 'status-error' : undefined}
                      onChange={(e) => setCompanyField('status', e.target.value)}
                      className={`w-full px-4 py-2 bg-dark-700 border border-dark-600 rounded-lg text-dark-50 focus:outline-none focus:ring-2 focus:ring-accent-500 ${invalidInputClass(!!fieldErrors.status)}`}
                    >
                      <option value="pending">Pending</option>
                      <option value="active">Active</option>
                      <option value="suspended">Suspended</option>
                      <option value="inactive">Inactive</option>
                    </select>
                    <FieldError id="status" error={fieldErrors.status} />
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      id="is_verified"
                      checked={formData.is_verified || false}
                      onChange={(e) => setFormData({ ...formData, is_verified: e.target.checked })}
                      className="w-4 h-4 rounded bg-dark-700 border-dark-600 text-accent-500 focus:ring-accent-500"
                    />
                    <label htmlFor="is_verified" className="text-sm text-dark-300">Verified</label>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      id="is_active"
                      checked={formData.is_active !== undefined ? formData.is_active : true}
                      onChange={(e) => setFormData({ ...formData, is_active: e.target.checked })}
                      className="w-4 h-4 rounded bg-dark-700 border-dark-600 text-accent-500 focus:ring-accent-500"
                    />
                    <label htmlFor="is_active" className="text-sm text-dark-300">Active</label>
                  </div>
                </>
              ) : (
                <>
                  <div>
                    <p className="text-sm text-dark-400 mb-1">Status</p>
                    {getStatusBadge(company?.status)}
                  </div>
                  <div>
                    <p className="text-sm text-dark-400 mb-1">Email Verified</p>
                    {company?.is_verified ? (
                      <div className="flex items-center gap-2">
                        <CheckCircle className="w-4 h-4 text-green-500" />
                        <span className="text-green-500 font-medium">Verified</span>
                      </div>
                    ) : (
                      <div className="flex items-center gap-2">
                        <XCircle className="w-4 h-4 text-red-500" />
                        <span className="text-red-500 font-medium">Not Verified</span>
                      </div>
                    )}
                    {company?.email_verified_at && (
                      <p className="text-xs text-dark-400 mt-1">
                        Verified: {new Date(company.email_verified_at).toLocaleDateString()}
                      </p>
                    )}
                  </div>
                  <div>
                    <p className="text-sm text-dark-400 mb-1">Active</p>
                    <p className="text-dark-50">{company?.is_active ? 'Yes' : 'No'}</p>
                  </div>
                </>
              )}
            </div>
          </Card>

          {/* Business Details */}
          <Card>
            <h3 className="text-lg font-bold text-dark-50 mb-4 flex items-center gap-2">
              <DollarSign className="w-5 h-5" />
              Business Details
            </h3>
            <div className="space-y-4">
              {isEditing ? (
                <>
                  <div>
                    <label className="block text-sm font-medium text-dark-300 mb-2">Pricing Tier</label>
                    <select
                      id="pricing_tier_id"
                      value={formData.pricing_tier_id || ''}
                      aria-invalid={fieldErrors.pricing_tier_id ? true : undefined}
                      aria-describedby={fieldErrors.pricing_tier_id ? 'pricing_tier_id-error' : undefined}
                      onChange={(e) => setCompanyField('pricing_tier_id', e.target.value ? parseInt(e.target.value) : null)}
                      className={`w-full px-4 py-2 bg-dark-700 border border-dark-600 rounded-lg text-dark-50 focus:outline-none focus:ring-2 focus:ring-accent-500 ${invalidInputClass(!!fieldErrors.pricing_tier_id)}`}
                      disabled={loadingTiers}
                    >
                      <option value="">Default Pricing (No Tier)</option>
                      {pricingTiers.map((tier) => (
                        <option key={tier.id} value={tier.id}>
                          {tier.pricing_tier_name} ({tier.percentage_adjustment >= 0 ? '+' : ''}{tier.percentage_adjustment}%)
                        </option>
                      ))}
                    </select>
                    <FieldError id="pricing_tier_id" error={fieldErrors.pricing_tier_id} />
                    <p className="text-xs text-dark-400 mt-1">
                      Companies without a tier see default pricing (MSRP)
                    </p>
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-dark-300 mb-2">Resale Certificate</label>
                    <Input
                      id="resale_certificate"
                      error={fieldErrors.resale_certificate}
                      value={formData.resale_certificate || ''}
                      onChange={(e) => setCompanyField('resale_certificate', e.target.value)}
                      placeholder="Resale Certificate Number"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-dark-300 mb-2">Credit Limit (cents)</label>
                    <Input
                      type="number"
                      value={formData.credit_limit || ''}
                      id="credit_limit"
                      error={fieldErrors.credit_limit}
                      onChange={(e) => setCompanyField('credit_limit', e.target.value ? parseInt(e.target.value) : null)}
                      placeholder="0"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-dark-300 mb-2">Payment Terms</label>
                    <Input
                      value={formData.payment_terms || ''}
                      id="payment_terms"
                      error={fieldErrors.payment_terms}
                      onChange={(e) => setCompanyField('payment_terms', e.target.value)}
                      placeholder="e.g., Net 30"
                    />
                  </div>
                </>
              ) : (
                <>
                  <div>
                    <p className="text-sm text-dark-400 mb-1">Pricing Tier</p>
                    {company?.pricing_tier_id ? (
                      <div>
                        {(() => {
                          const tier = pricingTiers.find(t => t.id === company.pricing_tier_id);
                          return tier ? (
                            <div>
                              <p className="text-dark-50 font-medium">{tier.pricing_tier_name}</p>
                              <p className="text-xs text-dark-400">
                                {tier.percentage_adjustment >= 0 ? '+' : ''}{tier.percentage_adjustment}% adjustment
                                {!tier.applies_to_all_products && tier.specific_categories && (
                                  <span> • {tier.specific_categories.length} categories</span>
                                )}
                              </p>
                            </div>
                          ) : (
                            <p className="text-dark-400">Loading tier info...</p>
                          );
                        })()}
                      </div>
                    ) : (
                      <p className="text-dark-50">Default Pricing (No Tier)</p>
                    )}
                  </div>
                  <div>
                    <p className="text-sm text-dark-400 mb-1">Resale Certificate</p>
                    <p className="text-dark-50">{company?.resale_certificate || 'N/A'}</p>
                  </div>
                  <div>
                    <p className="text-sm text-dark-400 mb-1">Credit Limit</p>
                    <p className="text-dark-50">{formatCurrency(company?.credit_limit)}</p>
                  </div>
                  <div>
                    <p className="text-sm text-dark-400 mb-1">Payment Terms</p>
                    <p className="text-dark-50">{company?.payment_terms || 'N/A'}</p>
                  </div>
                </>
              )}
            </div>
          </Card>

          {/* Admin Notes */}
          <Card>
            <h3 className="text-lg font-bold text-dark-50 mb-4">Admin Notes</h3>
            {isEditing ? (
              <>
              <textarea
                id="admin_notes"
                value={formData.admin_notes || ''}
                aria-invalid={fieldErrors.admin_notes ? true : undefined}
                aria-describedby={fieldErrors.admin_notes ? 'admin_notes-error' : undefined}
                onChange={(e) => setCompanyField('admin_notes', e.target.value)}
                rows={6}
                className={`w-full px-4 py-2 bg-dark-700 border border-dark-600 rounded-lg text-dark-50 focus:outline-none focus:ring-2 focus:ring-accent-500 ${invalidInputClass(!!fieldErrors.admin_notes)}`}
                placeholder="Internal admin notes..."
              />
              <FieldError id="admin_notes" error={fieldErrors.admin_notes} />
              </>
            ) : (
              <p className="text-dark-200 whitespace-pre-wrap">{company?.admin_notes || 'No notes'}</p>
            )}
          </Card>
        </div>
      </div>
    </AdminPage>
  );
};

export default AdminCompanyDetailView;


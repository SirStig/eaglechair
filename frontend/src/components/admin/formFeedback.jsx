import { useCallback, useRef, useState } from 'react';
import { useToast } from '../../contexts/ToastContext';
import {
  apiErrorText,
  fieldErrorsFromApi,
  focusFirstInvalid,
  invalidInputClass,
} from './formFeedback';

export function FieldError({ id, error }) {
  if (!error) return null;
  return (
    <p id={id ? `${id}-error` : undefined} className="mt-1.5 text-xs text-red-300" role="alert">
      {error}
    </p>
  );
}

/** Field error state, toast text, and input props for one admin form. */
export function useFormFeedback() {
  const toast = useToast();
  const [errors, setErrors] = useState({});
  const formRef = useRef(null);

  const clear = useCallback((field) => {
    setErrors((prev) => {
      if (!prev[field]) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });
  }, []);

  const reveal = useCallback((next) => {
    setErrors(next || {});
    requestAnimationFrame(() => focusFirstInvalid(formRef.current));
  }, []);

  const fail = useCallback((error, fields, fallback) => {
    const text = apiErrorText(error, fallback);
    const mapped = fieldErrorsFromApi(error, fields);
    setErrors(mapped);
    toast.error(text);
    requestAnimationFrame(() => focusFirstInvalid(formRef.current));
    return mapped;
  }, [toast]);

  const propsFor = (field, className) => ({
    id: field,
    'aria-invalid': errors[field] ? true : undefined,
    'aria-describedby': errors[field] ? `${field}-error` : undefined,
    className: [className, invalidInputClass(!!errors[field])].filter(Boolean).join(' '),
  });

  return { errors, setErrors, clear, reveal, fail, propsFor, formRef, toast };
}

import React from 'react';

interface UnifiedBackButtonProps {
  onClick?: () => void;
  label?: string;
  variant?: 'dark' | 'light' | 'emerald' | 'amber' | 'glass' | 'white';
  className?: string;
  title?: string;
}

/**
 * Top header back pill button is intentionally disabled app-wide for a clean,
 * premium mobile UI. Navigation relies on native Android system back, edge
 * gestures, and browser back handled step-by-step via navigationManager.
 */
export default function UnifiedBackButton(_props: UnifiedBackButtonProps) {
  return null;
}

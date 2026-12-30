import React from 'react';

interface MainAreaProps {
  children: React.ReactNode;
  className?: string;
}

export function MainArea({ children, className }: MainAreaProps) {
  const classes = ['app-main', className].filter(Boolean).join(' ');
  return <main className={classes}>{children}</main>;
}

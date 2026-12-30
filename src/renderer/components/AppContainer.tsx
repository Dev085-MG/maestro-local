import React from 'react';

interface AppContainerProps {
  header?: React.ReactNode;
  footer?: React.ReactNode;
  children: React.ReactNode;
}

export function AppContainer({ header, footer, children }: AppContainerProps) {
  return (
    <div className="app-container">
      {header}
      {children}
      {footer}
    </div>
  );
}

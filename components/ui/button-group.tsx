'use client';

import * as React from 'react';
import { type VariantProps, cva } from 'class-variance-authority';
import { cn } from '@/lib/utils';

const buttonGroupVariants = cva('flex overflow-hidden border', {
  variants: {
    orientation: {
      horizontal: 'flex-row divide-x rounded-md',
      vertical: 'flex-col divide-y rounded-md',
    },
  },
  defaultVariants: {
    orientation: 'horizontal',
  },
});

export interface ButtonGroupProps
  extends React.HTMLAttributes<HTMLDivElement>,
    VariantProps<typeof buttonGroupVariants> {}

const ButtonGroup = React.forwardRef<HTMLDivElement, ButtonGroupProps>(
  ({ className, orientation, ...props }, ref) => (
    <div
      ref={ref}
      className={cn(buttonGroupVariants({ orientation }), className)}
      role="group"
      {...props}
    />
  )
);
ButtonGroup.displayName = 'ButtonGroup';

const ButtonGroupText = React.forwardRef<HTMLSpanElement, React.HTMLAttributes<HTMLSpanElement>>(
  ({ className, ...props }, ref) => (
    <span
      ref={ref}
      className={cn(
        'flex items-center px-3 py-1 text-sm whitespace-nowrap select-none',
        className
      )}
      {...props}
    />
  )
);
ButtonGroupText.displayName = 'ButtonGroupText';

export { ButtonGroup, ButtonGroupText };

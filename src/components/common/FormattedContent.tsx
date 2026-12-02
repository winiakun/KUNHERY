import React, { useRef, useEffect } from 'react';

interface FormattedContentProps {
  content: string;
  className?: string;
}

export const FormattedContent: React.FC<FormattedContentProps> = ({ content, className = '' }) => {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (containerRef.current) {
      const imgs = containerRef.current.querySelectorAll('img');
      imgs.forEach(img => {
        img.onerror = () => {
          const driveId = img.getAttribute('data-drive-id');
          if (driveId && !img.src.includes('googleusercontent.com')) {
            img.src = `https://lh3.googleusercontent.com/d/${driveId}=s1600`;
          }
        };
      });
    }
  }, [content]);

  if (!content) return null;

  // Check if content contains HTML tags
  const hasHtml = /<[a-z][\s\S]*>/i.test(content);

  if (hasHtml) {
    return (
      <div
        ref={containerRef}
        className={`prose prose-sm max-w-none prose-slate [&_img]:max-w-full [&_img]:h-auto [&_img]:rounded-lg [&_img]:inline-block ${className}`}
        dangerouslySetInnerHTML={{ __html: content }}
      />
    );
  }

  return (
    <div className={`whitespace-pre-line ${className}`}>
      {content}
    </div>
  );
};

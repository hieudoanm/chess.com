'use client';

import type { FC } from 'react';
import type { PlayerInfo } from '@/components/apps/shared/types';

export const formatGeneratedAt = (iso: string): string => {
  const gen = new Date(iso);
  const date = gen.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
  const time = gen.toLocaleTimeString('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'UTC',
  });
  return `${date}, ${time} UTC`;
};

export const AppHeader: FC<{
  player: PlayerInfo;
  fallbackName: string;
  subtitle: string;
  generatedAt: string;
  scriptUrl: string;
}> = ({ player, fallbackName, subtitle, generatedAt, scriptUrl }) => {
  const name = player.name ?? fallbackName;
  return (
    <header className="px-5 py-6">
      <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center gap-4">
        {player.avatar && (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={player.avatar}
            alt=""
            className="border-base-300 h-14 w-14 rounded-xl border"
          />
        )}
        <div>
          <h1 className="text-xl font-bold">
            {player.url ? (
              <a
                href={player.url}
                target="_blank"
                rel="noopener noreferrer"
                className="hover:text-primary">
                {name}
              </a>
            ) : (
              name
            )}{' '}
            <span className="text-base-content/60 text-base font-normal">
              {subtitle}
            </span>
          </h1>
          <div className="text-base-content/60 text-sm">
            <a
              href={scriptUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="text-primary hover:underline">
              Generated
            </a>{' '}
            at {formatGeneratedAt(generatedAt)}
          </div>
        </div>
      </div>
    </header>
  );
};

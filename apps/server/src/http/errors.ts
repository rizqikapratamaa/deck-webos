import type { ApiErrorBody } from '@deck/shared';

export class HttpError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly extra: Partial<ApiErrorBody> = {},
  ) {
    super(message);
  }
}

export const sudoRequired = () =>
  new HttpError(403, 'sudo_required', 'This action needs sudo mode: re-enter your Deck password.', {
    sudoRequired: true,
  });

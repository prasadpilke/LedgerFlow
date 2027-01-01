import { logger } from '../../config/logger.js';
import type { NotificationMessage, NotificationProvider } from '../interfaces.js';

/** Stands in for a message service: it writes the message to the log and sends nothing. */
export class NoopNotificationProvider implements NotificationProvider {
  async send(message: NotificationMessage): Promise<void> {
    logger.info({ to: message.to, subject: message.subject }, 'Notification queued (noop)');
  }
}


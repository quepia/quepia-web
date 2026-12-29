import { Resend } from 'resend';
import { render } from '@react-email/components';
import ApprovalRequestEmail from '@/components/emails/ApprovalRequestEmail';
import DailyDigestEmail from '@/components/emails/DailyDigestEmail';
import MentionEmail from '@/components/emails/MentionEmail';
import ContactFormEmail from '@/components/emails/ContactFormEmail';
import GeneralNotificationEmail from '@/components/emails/GeneralNotificationEmail';
import ProposalEmail from '@/components/emails/ProposalEmail';
import EfemerideReminderEmail from '@/components/emails/EfemerideReminderEmail';
import { getEmailFromAddress, isUsingDefaultResendSender } from '@/lib/sistema/email-config';
// cleaned up imports

let resendClient: Resend | null | undefined;

function getResendClient() {
    if (resendClient !== undefined) return resendClient;
    resendClient = process.env.RESEND_API_KEY
        ? new Resend(process.env.RESEND_API_KEY)
        : null;
    return resendClient;
}

export type EmailType = 'approval_request' | 'daily_digest' | 'mention' | 'contact_form' | 'general_notification' | 'proposal' | 'efemeride_reminder';

export interface SendEmailParams {
    type: EmailType;
    to: string;
    data: Record<string, any>;
}

export async function sendEmail({ type, to, data }: SendEmailParams) {
    try {
        if (!type || !to || !data) {
            return { success: false, error: 'Missing required fields' };
        }

        let subject: string;
        let html: string;

        switch (type) {
            case 'approval_request':
                subject = `Solicitud de aprobación: ${data.assetName}`;
                html = await render(ApprovalRequestEmail(data as any));
                break;
            case 'daily_digest':
                subject = data.overdueCount > 0
                    ? `Tenés ${data.overdueCount} tarea${data.overdueCount === 1 ? '' : 's'} vencida${data.overdueCount === 1 ? '' : 's'}`
                    : `Resumen diario - ${new Date().toLocaleDateString('es-AR')}`;
                html = await render(DailyDigestEmail(data as any));
                break;
            case 'mention':
                subject = `${data.mentionerName} te mencionó en ${data.contextName}`;
                html = await render(MentionEmail(data as any));
                break;
            case 'contact_form':
                subject = `Nuevo Contacto: ${data.name} - ${data.service}`;
                html = await render(ContactFormEmail(data as any));
                break;
            case 'general_notification':
                subject = data.title || 'Nueva notificación de Quepia';
                html = await render(GeneralNotificationEmail(data as any));
                break;
            case 'proposal':
                subject = `Propuesta: ${data.proposalTitle}`;
                html = await render(ProposalEmail(data as any));
                break;
            case 'efemeride_reminder':
                subject = `Recordatorio: ${data.efemerideName} ${data.daysLeft === 0 ? 'es hoy' : data.daysLeft === 1 ? 'es mañana' : `en ${data.daysLeft} días`}`;
                html = await render(EfemerideReminderEmail(data as any));
                break;
            default:
                return { success: false, error: `Unsupported email type: ${type}` };
        }

        const resend = getResendClient();
        if (!resend) {
            console.log('[DEV] RESEND_API_KEY missing. Email simulated:', { to, subject, type });
            return { success: true, dev: true };
        }

        const emailFrom = getEmailFromAddress();
        const usingDefaultResendSender = isUsingDefaultResendSender();

        const { data: result, error } = await resend.emails.send({
            from: emailFrom,
            to,
            subject,
            html,
        });

        if (error) {
            console.error('Error sending email via Resend:', error);
            const configuredSenderHint = usingDefaultResendSender
                ? ' EMAIL_FROM/RESEND_FROM no esta configurado con un remitente validado en Resend.'
                : '';
            return { success: false, error: `${error.message}${configuredSenderHint}`.trim() };
        }

        return { success: true, id: result?.id };
    } catch (err) {
        console.error('Error in sendEmail service:', err);
        return { success: false, error: 'Internal service error' };
    }
}

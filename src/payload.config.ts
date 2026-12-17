import { postgresAdapter } from '@payloadcms/db-postgres'
import { nodemailerAdapter } from '@payloadcms/email-nodemailer'
import { lexicalEditor } from '@payloadcms/richtext-lexical'
import path from 'path'
import { buildConfig } from 'payload'
import { fileURLToPath } from 'url'
import sharp from 'sharp'

import { Users } from './collections/Users'
import { Media } from './collections/Media'
import { migrations } from './migrations'
import { bookingPlugin } from './plugins/booking/bookingPlugin'

const filename = fileURLToPath(import.meta.url)
const dirname = path.dirname(filename)

const smtpUser = process.env.SMTP_USER
const smtpPassword = process.env.SMTP_PASS
const smtpPort = Number(process.env.SMTP_PORT || 587)
const emailAdapter =
  smtpUser && smtpPassword
    ? nodemailerAdapter({
        // Chez Brevo, Resend, etc., l'identifiant SMTP n'est pas l'adresse d'expéditeur.
        defaultFromAddress: process.env.SMTP_FROM_ADDRESS?.trim() || smtpUser,
        defaultFromName: process.env.SMTP_FROM_NAME || 'Colcom',
        transportOptions: {
          host: process.env.SMTP_HOST || 'smtp.gmail.com',
          port: smtpPort,
          secure: smtpPort === 465,
          auth: {
            user: smtpUser,
            pass: smtpPassword,
          },
        },
      })
    : undefined

export default buildConfig({
  admin: {
    user: Users.slug,
    importMap: {
      baseDir: path.resolve(dirname),
    },
  },
  collections: [Users, Media],
  editor: lexicalEditor(),
  secret: process.env.PAYLOAD_SECRET || '',
  typescript: {
    outputFile: path.resolve(dirname, 'payload-types.ts'),
  },
  db: postgresAdapter({
    migrationDir: path.resolve(dirname, 'migrations'),
    prodMigrations: migrations,
    pool: {
      connectionString: process.env.DATABASE_URL || '',
    },
  }),
  sharp,
  ...(emailAdapter ? { email: emailAdapter } : {}),
  plugins: [bookingPlugin({ enabled: true })],
})

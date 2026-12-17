import { Schema, model, type InferSchemaType } from 'mongoose';
import {
  isInstitutionalEmail,
  STAFF_EMAIL_DOMAIN,
  STUDENT_EMAIL_DOMAIN,
} from '../../lib/validators.js';

export const ROLES = ['admin', 'teacher', 'student'] as const;
export type Role = (typeof ROLES)[number];

export const USER_STATUSES = ['invited', 'active', 'disabled'] as const;
export type UserStatus = (typeof USER_STATUSES)[number];

export const LOCALES = ['es', 'ca-valencia', 'en'] as const;
export type Locale = (typeof LOCALES)[number];

/** Campos que nunca deben salir de la API, aunque alguien olvide filtrarlos. */
const SECRET_FIELDS = ['passwordHash', 'icalTokenHash', 'totp'] as const;

const userSchema = new Schema(
  {
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      maxlength: 254,
    },
    name: { type: String, required: true, trim: true, minlength: 1, maxlength: 100 },
    // Tutor, delegado y responsable de Legado no son roles: se derivan de los cursos.
    role: { type: String, enum: ROLES, required: true },
    status: { type: String, enum: USER_STATUSES, required: true, default: 'invited' },
    // `select: false`: hay que pedirlos explícitamente con `.select('+passwordHash')`.
    passwordHash: { type: String, select: false },
    locale: { type: String, enum: LOCALES, required: true, default: 'es' },
    icalTokenHash: { type: String, select: false },
    // Verificación en dos pasos (TOTP), solo para el personal. El secreto va cifrado con una
    // clave derivada del pepper; los códigos de recuperación, como HMAC. Sin `enabledAt` la
    // activación está a medias (falta confirmar un código) y no se pide al entrar.
    totp: {
      type: new Schema(
        {
          secretEnc: { type: String, required: true },
          enabledAt: { type: Date },
          /** Último paso de 30 s aceptado: un código ya usado no vale otra vez. */
          lastStep: { type: Number, required: true, default: -1 },
          recovery: { type: [String], required: true, default: [] },
        },
        { _id: false },
      ),
      select: false,
      required: false,
      default: undefined,
    },
    // Permiso de jefatura de estudios (P9): solo en cuentas de profesor. Lo concede y lo
    // retira la administración; se guarda quién y cuándo. Ausente = sin permiso.
    headOfStudies: {
      type: new Schema(
        {
          grantedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
          grantedAt: { type: Date, required: true },
        },
        { _id: false },
      ),
      required: false,
      default: undefined,
    },
    // Responsable de Legado (spec 002): solo en cuentas de profesor. Lo dan y lo quitan la
    // administración y la jefatura. Ausente = no lo es.
    legacyManager: {
      type: new Schema(
        {
          grantedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
          grantedAt: { type: Date, required: true },
        },
        { _id: false },
      ),
      required: false,
      default: undefined,
    },
  },
  {
    timestamps: true,
    toJSON: {
      versionKey: false,
      transform: (_doc, ret: Record<string, unknown>) => {
        for (const field of SECRET_FIELDS) Reflect.deleteProperty(ret, field);
        return ret;
      },
    },
  },
);

// El feed iCal busca al usuario por el hash de su enlace; `sparse`: quien no tiene enlace no ocupa.
userSchema.index({ icalTokenHash: 1 }, { unique: true, sparse: true });

// El alumnado usa el dominio @alu.edu.gva.es y el profesorado @edu.gva.es. Una cuenta de
// administración puede usar cualquiera de los dos: la primera la puede crear un alumno que
// mantiene la aplicación, hasta cederla (las que se invitan desde el panel son @edu.gva.es).
const DOMAINS_BY_ROLE: Record<Role, readonly string[]> = {
  student: [STUDENT_EMAIL_DOMAIN],
  teacher: [STAFF_EMAIL_DOMAIN],
  admin: [STAFF_EMAIL_DOMAIN, STUDENT_EMAIL_DOMAIN],
};
/** ¿El correo es del dominio que corresponde al rol? */
export function emailFitsRole(email: string, role: Role): boolean {
  return DOMAINS_BY_ROLE[role].some((domain) => isInstitutionalEmail(email, domain));
}
userSchema.path('email').validate(function (this: { role?: Role }, email: string) {
  return emailFitsRole(email, this.role ?? 'teacher');
}, 'El correo no pertenece al dominio que corresponde a su rol');

// Un usuario activo siempre tiene contraseña; uno invitado aún no.
userSchema.pre('validate', function () {
  if (this.status === 'active' && !this.passwordHash) {
    this.invalidate('passwordHash', 'Un usuario activo necesita contraseña');
  }
});

export type UserFields = InferSchemaType<typeof userSchema>;
export const User = model('User', userSchema);

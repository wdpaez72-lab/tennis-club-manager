export interface LoginActionState {
  error?: string;
  fieldErrors?: Partial<Record<'email' | 'password', string>>;
}

export const initialLoginActionState: LoginActionState = {};

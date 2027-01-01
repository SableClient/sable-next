use proc_macro2::TokenStream;
use quote::{format_ident, quote};
use syn::punctuated::Punctuated;
use syn::spanned::Spanned;
use syn::{
    Error, FnArg, GenericArgument, Ident, ItemFn, Pat, PatIdent, PathArguments, Result, ReturnType,
    Token, Type,
};

pub(crate) fn expand(
    options: &Punctuated<Ident, Token![,]>,
    function: &ItemFn,
) -> Result<TokenStream> {
    let ItemFn {
        attrs, sig, block, ..
    } = function;
    let mut inputs = sig.inputs.iter();
    let (context, context_type) = inputs
        .next()
        .map(argument)
        .transpose()?
        .map(|(_, name, ty)| (name, ty))
        .ok_or_else(|| {
            Error::new(
                sig.span(),
                "expected `session: &SignedIn` or `core: &Arc<Core>`",
            )
        })?;
    let handler = match context_type {
        Type::Reference(reference) if ends_with(&reference.elem, "SignedIn") => {
            quote!(crate::api::SessionHandler)
        }
        _ => quote!(crate::api::Handler),
    };
    let consts = options
        .iter()
        .map(|option| {
            let name = match option.to_string().as_str() {
                "foreground" => quote!(FOREGROUND),
                "ends_with_session" => quote!(ENDS_WITH_SESSION),
                _ => {
                    return Err(Error::new(
                        option.span(),
                        "expected `foreground` or `ends_with_session`",
                    ));
                }
            };
            Ok(quote!(const #name: bool = true;))
        })
        .collect::<Result<Vec<_>>>()?;

    let fields = inputs.map(argument).collect::<Result<Vec<_>>>()?;
    let (params, declaration, binding) = match fields.as_slice() {
        [(_, name, ty)] if name.ident == "params" => {
            (quote!(#ty), quote!(#(#attrs)*), quote!(let #name = self;))
        }
        fields => {
            let params = format_ident!("{}Params", camel(&sig.ident.to_string()));
            let declared = fields.iter().map(|(attrs, name, ty)| {
                let name = &name.ident;
                quote!(#(#attrs)* pub #name: #ty)
            });
            let names = fields.iter().map(|(_, name, _)| name);
            (
                quote!(#params),
                quote! {
                    #(#attrs)*
                    #[sable_macros::wire(params)]
                    pub struct #params { #(#declared),* }
                },
                quote!(let Self { #(#names),* } = self;),
            )
        }
    };
    let output = &sig.output;
    let ok = ok_type(output)?;
    let statements = &block.stmts;
    let run = if sig.asyncness.is_some() {
        quote! {
            async fn run(self, #context: #context_type) #output {
                #binding
                #(#statements)*
            }
        }
    } else {
        quote! {
            fn run(
                self,
                #context: #context_type,
            ) -> impl ::std::future::Future<Output = Result<Self::Ok, crate::protocol::RpcError>> {
                ::std::future::ready((move || #output {
                    #binding
                    #(#statements)*
                })())
            }
        }
    };
    Ok(quote! {
        #declaration

        impl #handler for #params {
            type Ok = #ok;
            #(#consts)*

            #run
        }
    })
}

fn argument(input: &FnArg) -> Result<(&[syn::Attribute], &PatIdent, &Type)> {
    match input {
        FnArg::Typed(typed) => match &*typed.pat {
            Pat::Ident(name) => Ok((&typed.attrs, name, &typed.ty)),
            pattern => Err(Error::new(pattern.span(), "expected a name")),
        },
        FnArg::Receiver(receiver) => Err(Error::new(receiver.span(), "expected a function")),
    }
}

fn ends_with(ty: &Type, name: &str) -> bool {
    matches!(ty, Type::Path(path) if path.path.segments.last().is_some_and(|last| last.ident == name))
}

fn ok_type(output: &ReturnType) -> Result<&Type> {
    if let ReturnType::Type(_, ty) = output
        && let Type::Path(path) = &**ty
        && let Some(last) = path.path.segments.last()
        && let PathArguments::AngleBracketed(arguments) = &last.arguments
        && let Some(GenericArgument::Type(ok)) = arguments.args.first()
    {
        return Ok(ok);
    }
    Err(Error::new(output.span(), "expected a `Result`"))
}

fn camel(name: &str) -> String {
    name.split('_')
        .flat_map(|word| {
            let mut letters = word.chars();
            letters
                .next()
                .map(|first| first.to_ascii_uppercase())
                .into_iter()
                .chain(letters)
        })
        .collect()
}

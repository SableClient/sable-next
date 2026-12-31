mod rpc;

use proc_macro::TokenStream;
use quote::quote;
use syn::punctuated::Punctuated;
use syn::{
    Data, DeriveInput, Error, Field, GenericArgument, Ident, ItemFn, Meta, PathArguments, Token,
    Type, parse_macro_input, parse_quote,
};

#[proc_macro_attribute]
pub fn wire(args: TokenStream, item: TokenStream) -> TokenStream {
    let mode = parse_macro_input!(args as Option<Ident>);
    let mut item = parse_macro_input!(item as DeriveInput);
    let inline = quote!(#[cfg_attr(feature = "typegen", derive(specta::Type), specta(inline))]);
    let head = match mode {
        None => quote!(#[cfg_attr(feature = "typegen", derive(specta::Type))]),
        Some(mode) if mode == "inline" => inline,
        Some(mode) if mode == "params" => quote! {
            #[derive(Debug, serde::Deserialize)]
            #inline
        },
        Some(mode) => {
            return Error::new(mode.span(), "expected `inline` or `params`")
                .into_compile_error()
                .into();
        }
    };
    match &mut item.data {
        Data::Struct(data) => data.fields.iter_mut().for_each(annotate),
        Data::Enum(data) => data
            .variants
            .iter_mut()
            .flat_map(|variant| variant.fields.iter_mut())
            .for_each(annotate),
        Data::Union(_) => {}
    }
    quote!(#head #item).into()
}

/// Turns an RPC method into its params type and handler. The first argument is the session or the
/// core, and the others are the wire params, or one `params` of an existing type.
#[proc_macro_attribute]
pub fn rpc(args: TokenStream, item: TokenStream) -> TokenStream {
    let options = parse_macro_input!(args with Punctuated::<Ident, Token![,]>::parse_terminated);
    let function = parse_macro_input!(item as ItemFn);
    rpc::expand(&options, &function)
        .unwrap_or_else(Error::into_compile_error)
        .into()
}

fn annotate(field: &mut Field) {
    let explicit = field.attrs.iter().any(
        |attr| matches!(&attr.meta, Meta::List(list) if list.tokens.to_string().contains("specta")),
    );
    let mut ty = field.ty.clone();
    if !explicit && to_typescript(&mut ty) {
        field
            .attrs
            .push(parse_quote!(#[cfg_attr(feature = "typegen", specta(type = #ty))]));
    }
}

fn to_typescript(ty: &mut Type) -> bool {
    let Type::Path(path) = ty else { return false };
    let Some(last) = path.path.segments.last_mut() else {
        return false;
    };
    let name = last.ident.to_string();
    match name.as_str() {
        "u64" | "i64" | "usize" | "f32" | "f64" => {
            *ty = parse_quote!(specta_typescript::Number<#ty>);
        }
        "Value" => *ty = parse_quote!(specta_typescript::Unknown),
        _ if name.starts_with("Owned") => *ty = parse_quote!(String),
        _ => {
            let PathArguments::AngleBracketed(args) = &mut last.arguments else {
                return false;
            };
            let mut changed = false;
            for arg in &mut args.args {
                if let GenericArgument::Type(ty) = arg {
                    changed |= to_typescript(ty);
                }
            }
            return changed;
        }
    }
    true
}

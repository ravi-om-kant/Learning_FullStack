//react-redux's hook factories. withTypes() attaches the store's types to them.
import { useDispatch, useSelector } from "react-redux";
//type-only imports from the store file. "import type" is erased at runtime, which avoids a circular import.
import type { AppDispatch, RootState } from "./index";

//a dispatch hook that knows about your actions and thunks.
export const useAppDispatch = useDispatch.withTypes<AppDispatch>();
//a selector hook that autocompletes state.auth, state.cart, etc.
export const useAppSelector = useSelector.withTypes<RootState>();
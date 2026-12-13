import { Route, Routes } from 'react-router-dom'
import { AdminRoute } from './AdminRoute'
import { ProtectedRoute } from './ProtectedRoute'

import Home from '@/pages/Home'
import Cart from '@/pages/Cart'

import Login from '@/pages/auth/Login'
import Register from '@/pages/auth/Register'
import VerifyEmail from '@/pages/auth/VerifyEmail'
import ForgotPassword from '@/pages/auth/ForgotPassword'
import ResetPassword from '@/pages/auth/ResetPassword'
import OtpLogin from '@/pages/auth/OtpLogin'

import ProductList from '@/pages/catalog/ProductList'
import ProductDetail from '@/pages/catalog/ProductDetail'
import Checkout from '@/pages/catalog/Checkout'
import OrderConfirmation from '@/pages/catalog/OrderConfirmation'

import Profile from '@/pages/account/Profile'
import Orders from '@/pages/account/Orders'
import OrderDetail from '@/pages/account/OrderDetail'
import Addresses from '@/pages/account/Addresses'
import Wishlist from '@/pages/account/Wishlist'
import Sessions from '@/pages/account/Sessions'

import Dashboard from '@/pages/admin/Dashboard'
import AdminProducts from '@/pages/admin/Products'
import AdminOrders from '@/pages/admin/AdminOrders'
import Users from '@/pages/admin/Users'

export default function AppRoutes() {
  return (
    <Routes>
      {/* 404 */}
      <Route path="*" element={<h1>404 — Page Not Found</h1>} />

      {/* Public */}
      <Route path="/" element={<Home />} />
      <Route path="/login" element={<Login />} />
      <Route path="/register" element={<Register />} />
      <Route path="/verify-email" element={<VerifyEmail />} />
      <Route path="/forgot-password" element={<ForgotPassword />} />
      <Route path="/reset-password" element={<ResetPassword />} />
      <Route path="/otp-login" element={<OtpLogin />} />
      <Route path="/products" element={<ProductList />} />
      <Route path="/products/:product_id" element={<ProductDetail />} />

      {/* Protected — must be logged in */}
      <Route element={<ProtectedRoute />}>
        <Route path="/cart" element={<Cart />} />
        <Route path="/checkout" element={<Checkout />} />
        <Route path="/checkout/success" element={<OrderConfirmation />} />
        <Route path="/account/profile" element={<Profile />} />
        <Route path="/account/orders" element={<Orders />} />
        <Route path="/account/orders/:id" element={<OrderDetail />} />
        <Route path="/account/addresses" element={<Addresses />} />
        <Route path="/account/wishlist" element={<Wishlist />} />
        <Route path="/account/sessions" element={<Sessions />} />
      </Route>

      {/* Admin only */}
      <Route element={<AdminRoute />}>
        <Route path="/admin" element={<Dashboard />} />
        <Route path="/admin/products" element={<AdminProducts />} />
        <Route path="/admin/orders" element={<AdminOrders />} />
        <Route path="/admin/users" element={<Users />} />
      </Route>
    </Routes>
  )
}
